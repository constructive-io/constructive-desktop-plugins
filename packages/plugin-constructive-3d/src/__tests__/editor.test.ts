import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  Constructive3DPlayer,
  Constructive3DThreeScene,
} from '@constructive-3d/threejs';
import { Frustum, Matrix4, Vector3, type Mesh, type PointLight } from 'three';
import {
  evaluateFrame,
  fromStorageGraph,
  serializeStorageGraph,
} from '@constructive-3d/core';
import {
  allPanes,
  createWorkspaceStore,
  memoryPersistence,
  restored,
  nodeAt,
  layoutOf,
  type WorkspaceExtension,
} from '@constructive-desktop/plugin-workspace/kit';
import {
  graphCommands,
  flowOf,
} from '../../../plugin-flow-graph/src/commands.ts';
import { compileText } from '../scene.ts';
import { editRequest } from '../input.ts';
import { playbackOf, restorePlayback } from '../playback.ts';
import { fileCommand } from '../files.ts';
import {
  editorView,
  initializeScene,
  paneOf,
  sceneOf,
  c3dCommands,
} from '../state.ts';

const extensions: WorkspaceExtension[] = [
  {
    id: 'c3d',
    commands: c3dCommands,
    panes: { 'c3d.editor': { initialize: initializeScene } as never },
  },
  {
    id: 'graph',
    commands: graphCommands,
    panes: { 'graph.canvas': {} as never },
  },
];
function make() {
  const persistence = memoryPersistence();
  const store = createWorkspaceStore({ extensions, persistence });
  assert.equal(store.runLine('c3d').ok, true);
  return { store, persistence };
}

test('an imported authored camera survives pane storage, modeling and workspace saves', () => {
  const { store, persistence } = make();
  const text = `add cube
name block
add camera
name overview
position 20 15 -25
camera lookat 0 0 0
view camera overview`;
  assert.equal(store.dispatch({ name: 'c3d.source', args: { text } }).ok, true);
  const cameraOf = (state: ReturnType<typeof store.getSnapshot>) => {
    const result = fromStorageGraph(sceneOf(state, paneOf(state)));
    assert.ok('value' in result);
    return result.value.view?.camera;
  };
  assert.equal(cameraOf(store.getSnapshot()), '/obj/overview');
  assert.equal(store.runLine('c3d.edit "m 1 0 0" --path /obj/block').ok, true);
  assert.equal(cameraOf(store.getSnapshot()), '/obj/overview');
  assert.equal(store.runLine('workspace.save camera').ok, true);
  const loaded = createWorkspaceStore({ extensions, persistence });
  assert.equal(loaded.runLine('workspace.load camera').ok, true);
  assert.equal(cameraOf(loaded.getSnapshot()), '/obj/overview');
});

test('the released renderer preserves core mesh colors and point-light instances', () => {
  const compiled = fromStorageGraph(
    compileText(`add cube
name colored
add light
name lamps
light point`)
  );
  assert.ok('value' in compiled);
  const result = evaluateFrame(compiled.value, 0);
  assert.ok('value' in result);
  const mesh = result.value.objects.find(
    (object) => object.path === '/obj/colored'
  );
  const lamp = result.value.objects.find(
    (object) => object.path === '/obj/lamps'
  );
  assert.ok(mesh);
  assert.ok(lamp?.light);
  const colors = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const scene = new Constructive3DThreeScene();
  try {
    scene.applyFrameSnapshot({
      ...result.value,
      objects: [
        {
          ...mesh,
          geometry: undefined,
          proceduralGeometry: {
            primitive: 'mesh',
            positions: [0, 0, 0, 1, 0, 0, 0, 1, 0],
            indices: [0, 1, 2],
            colors,
          },
        },
        {
          ...lamp,
          lightInstances: [
            { ...lamp.light, position: [10, 0, 0] },
            { ...lamp.light, position: [20, 0, 0] },
          ],
        },
      ],
    });
    const renderedMesh = scene.getObject(mesh.path)?.children[0] as
      Mesh | undefined;
    assert.ok(renderedMesh?.isMesh);
    assert.deepEqual(
      Array.from(renderedMesh.geometry.getAttribute('color').array),
      colors
    );
    assert.ok(!Array.isArray(renderedMesh.material));
    assert.equal(renderedMesh.material.vertexColors, true);
    const positions: number[][] = [];
    scene.scene.traverse((object) => {
      if ((object as PointLight).isPointLight)
        positions.push(object.position.toArray());
    });
    assert.deepEqual(positions, [
      [10, 0, 0],
      [20, 0, 0],
    ]);
  } finally {
    scene.dispose();
  }
});

test('focusing pane-owned scene data is rejected without leaving a renderable layout', () => {
  const { store } = make();
  const before = store.hash();
  assert.equal(store.runLine('focus /c3d/scene').ok, false);
  assert.equal(store.hash(), before);
  assert.ok(
    layoutOf(store.getSnapshot().graph, store.getSnapshot().view.scope)
  );
});

test('the starter scene frames all geometry after its storage round trip, without pressing frame', () => {
  const { store } = make();
  const compiled = fromStorageGraph(
    sceneOf(store.getSnapshot(), paneOf(store.getSnapshot()))
  );
  assert.ok('value' in compiled);
  const player = new Constructive3DPlayer(compiled.value, {
    renderer: { render() {} },
  });
  try {
    assert.ok('value' in player.renderFrame(0));
    const camera = player.getSceneCamera();
    assert.ok(camera);
    camera.updateMatrixWorld(true);
    const frustum = new Frustum().setFromProjectionMatrix(
      new Matrix4().multiplyMatrices(
        camera.projectionMatrix,
        camera.matrixWorldInverse
      )
    );
    const bounds = player.adapter.bounds();
    assert.equal(bounds.isEmpty(), false);
    for (const x of [bounds.min.x, bounds.max.x])
      for (const y of [bounds.min.y, bounds.max.y])
        for (const z of [bounds.min.z, bounds.max.z])
          assert.equal(frustum.containsPoint(new Vector3(x, y, z)), true);
  } finally {
    player.dispose();
  }
});

test('control nudges apply relative edits at full paths, preserve other objects and undo atomically', () => {
  const { store } = make();
  const pane = paneOf(store.getSnapshot());
  const path = '/obj/block';
  const sceneHash = () => store.hash(`${pane.address}/scene`);
  const matrix = (path: string) => {
    const scene = fromStorageGraph(sceneOf(store.getSnapshot(), pane));
    assert.ok('value' in scene, JSON.stringify(scene));
    const frame = evaluateFrame(scene.value, 0);
    assert.ok('value' in frame, JSON.stringify(frame));
    return frame.value.objects.find((o) => o.path === path).worldMatrix;
  };
  const before = sceneHash();
  const sphere = matrix('/obj/sphere');
  assert.deepEqual(
    editRequest(
      store,
      pane.address,
      { action: 'nudge', mode: 'move', path, delta: [1, 0, 0] },
      () => {}
    ),
    { ok: true }
  );
  const moved = sceneHash();
  assert.notEqual(moved, before);
  assert.equal(matrix(path)[12], -4);
  assert.deepEqual(matrix('/obj/sphere'), sphere);
  assert.deepEqual(
    editRequest(
      store,
      pane.address,
      { action: 'nudge', mode: 'rotate', path, delta: [0, -15, 0] },
      () => {}
    ),
    { ok: true }
  );
  assert.ok(Math.abs(matrix(path)[0] - Math.cos(Math.PI / 12)) < 1e-8);
  assert.ok(Math.abs(matrix(path)[2] - Math.sin(Math.PI / 12)) < 1e-8);
  assert.equal(editorView(store.getSnapshot(), pane).selection, path);
  assert.equal(
    editRequest(store, pane.address, { action: 'undo' }, () => {}).ok,
    true
  );
  assert.equal(sceneHash(), moved);
  assert.equal(
    editRequest(store, pane.address, { action: 'undo' }, () => {}).ok,
    true
  );
  assert.equal(sceneHash(), before);
  assert.equal(
    editRequest(store, pane.address, { action: 'redo' }, () => {}).ok,
    true
  );
  assert.equal(sceneHash(), moved);
  const hash = store.hash();
  assert.equal(store.runLine('c3d.edit "not-a-command"').ok, false);
  assert.equal(store.hash(), hash);
});

test('reseed changes the selected procedural seed once and undoes, never an unseeded object', () => {
  const { store } = make();
  const pane = paneOf(store.getSnapshot());
  const hash = store.hash();
  assert.equal(
    editRequest(
      store,
      pane.address,
      { action: 'reseed', path: '/obj/block' },
      () => {}
    ).ok,
    false
  );
  assert.equal(store.hash(), hash);
  assert.equal(
    store.dispatch({
      name: 'c3d.source',
      args: { text: 'add /geo/lots noise\nset seed 7' },
    }).ok,
    true
  );
  const before = store.hash(`${pane.address}/scene`);
  assert.deepEqual(
    editRequest(
      store,
      pane.address,
      { action: 'reseed', path: '/geo/lots' },
      () => {}
    ),
    { ok: true }
  );
  const scene = sceneOf(store.getSnapshot(), pane);
  const compiled = fromStorageGraph(scene);
  assert.ok('value' in compiled, JSON.stringify(compiled));
  const lots = compiled.value.graph.nodes.find(
    (n) => n.name === encodeURIComponent('/geo/lots')
  );
  assert.equal(lots.props.find((p) => p.name === 'seed').value, 8);
  assert.equal(store.runLine('undo').ok, true);
  assert.equal(store.hash(`${pane.address}/scene`), before);
});

test('scene is a playable content-hashed subnet inside the pane, not a source command log', () => {
  const { store } = make();
  const pane = paneOf(store.getSnapshot());
  const scene = sceneOf(store.getSnapshot(), pane);
  const compiled = fromStorageGraph(scene);
  assert.ok('value' in compiled, JSON.stringify(compiled));
  assert.ok('value' in evaluateFrame(compiled.value, 0));
  assert.equal(
    nodeAt(store.getSnapshot().graph, `${pane.address}/scene`).type,
    'core:subnet'
  );
  assert.deepEqual(store.issues(), []);
  assert.equal(store.hash(`${pane.address}/scene`).length, 64);
  assert.equal(
    JSON.stringify(store.getSnapshot().graph).includes('add cube'),
    false
  );
  assert.ok(serializeStorageGraph(scene));
});

test('whole workspace file restores splits, active pane, view and standalone scenes with one undo', async () => {
  const { store } = make();
  const pane = paneOf(store.getSnapshot());
  assert.equal(store.runLine('c3d.mode rotate').ok, true);
  store.runLine('split column terminal --name console');
  store.dispatch({
    name: 'c3d.view',
    args: {
      target: pane.address,
      viewer: { position: [1, 2, 3], target: [0, 0, 0] },
    },
  });
  store.dispatch({
    name: 'c3d.select',
    args: { target: pane.address, path: '/obj/block' },
  });
  const graph = JSON.parse(JSON.stringify(store.getSnapshot().graph));
  const other = createWorkspaceStore({ extensions });
  assert.equal(
    other.dispatch(
      await fileCommand(
        { name: 'workspace.fbp', text: async () => JSON.stringify(graph) },
        pane.address
      )
    ).ok,
    true
  );
  assert.equal(other.hash(), store.hash());
  assert.equal(other.getSnapshot().view.focus, '/console');
  assert.equal(editorView(other.getSnapshot(), pane).selection, '/obj/block');
  assert.equal(editorView(other.getSnapshot(), pane).mode, 'rotate');
  assert.equal(other.runLine('undo').ok, true);
  assert.equal(allPanes(other.getSnapshot().graph).length, 0);
});

test('edits are atomic, undoable and local to the owning pane', () => {
  const { store } = make();
  const first = paneOf(store.getSnapshot());
  const hash = store.hash(`${first.address}/scene`);
  assert.equal(store.runLine('c3d').ok, true);
  const second = paneOf(store.getSnapshot());
  assert.notEqual(first.id, second.id);
  const before = store.hash();
  assert.equal(
    store.dispatch({ name: 'c3d.source', args: { text: 'not-a-command' } }).ok,
    false
  );
  assert.equal(store.hash(), before);
  const graph = JSON.parse(
    JSON.stringify(compileText('add cube\nname changed'))
  );
  assert.equal(
    store.dispatch({ name: 'c3d.import', args: { graph } }).ok,
    true
  );
  assert.equal(store.hash(`${first.address}/scene`), hash);
  assert.deepEqual(store.issues(), []);
  store.runLine('undo');
  assert.equal(
    sceneOf(store.getSnapshot(), second).nodes.length,
    sceneOf(store.getSnapshot(), first).nodes.length
  );
  store.runLine('redo');
  assert.equal(
    sceneOf(store.getSnapshot(), second).nodes.some((n) => n.name === 'obj'),
    true
  );
});

test('generic insert/split initialize a complete scene in the command, with one undo and no mounted pane', () => {
  const { store } = make();
  const original = store.hash();
  assert.equal(store.runLine('split row c3d.editor').ok, true);
  const pane = paneOf(store.getSnapshot());
  assert.ok(sceneOf(store.getSnapshot(), pane));
  assert.deepEqual(store.issues(), []);
  const split = store.hash();
  store.runLine('undo');
  assert.equal(store.hash(), original);
  store.runLine('redo');
  assert.equal(store.hash(), split);
  // Export/reimport is canonical: it cannot accumulate renamed definitions.
  const scene = sceneOf(store.getSnapshot(), pane);
  assert.equal(
    store.dispatch({
      name: 'c3d.import',
      args: { graph: JSON.parse(JSON.stringify(scene)) },
    }).ok,
    true
  );
  assert.equal(store.hash(), split);
});

test('open in graph shows the original scene in Flows and keeps it read-only', () => {
  const { store } = make();
  const pane = paneOf(store.getSnapshot());
  const hash = store.hash(`${pane.address}/scene`);
  store.dispatch({ name: 'c3d.select', args: { path: '/obj/block' } });
  const result = store.runLine('c3d.graph');
  assert.equal(result.ok, true, JSON.stringify(result));
  const doc = flowOf(store.getSnapshot());
  assert.equal(doc.source, `${pane.address}/scene`);
  assert.equal(doc.scope, 'obj');
  assert.equal(doc.selected, 'block');
  assert.ok(doc.graph.nodes.some((n) => n.name === 'block'));
  assert.equal(
    allPanes(store.getSnapshot().graph).find(
      (p) => p.address === store.getSnapshot().view.focus
    ).kind,
    'graph.canvas'
  );
  assert.equal(store.runLine('remove-node block').ok, false);
  assert.equal(store.runLine('clear-graph').ok, false);
  assert.equal(store.runLine('subnet block').ok, false);
  assert.equal(store.runLine('graph.run').ok, false);
  assert.equal(store.hash(`${pane.address}/scene`), hash);
  assert.equal(store.runLine('graph.open').ok, true);
  assert.equal(flowOf(store.getSnapshot()).source, undefined);
});

test('Constructive3D scene definitions never become addable JavaScript flow types', () => {
  const { store } = make();
  assert.equal(store.runLine('c3d.graph').ok, true);
  const sceneType = flowOf(store.getSnapshot()).types[0];
  assert.equal(sceneType.context, 'constructive-3d');
  assert.equal(store.runLine('graph.open').ok, true);
  assert.ok(flowOf(store.getSnapshot()).types.every((d) => d.context === 'js'));
  assert.equal(
    store.runLine(`add-node ${sceneType.category}:${sceneType.name}`).ok,
    false
  );
  assert.equal(store.runLine('add-node const:number --name n').ok, true);
  assert.equal(store.runLine('graph.run').ok, true);
});

test('open in graph reveals an existing graph pane inside a different group', () => {
  const { store } = make();
  assert.equal(store.runLine('c3d.graph').ok, true);
  assert.equal(store.runLine('group /flows --name inspect').ok, true);
  assert.equal(store.runLine('focus /c3d').ok, true);
  assert.equal(store.runLine('c3d.graph').ok, true);
  assert.equal(store.getSnapshot().view.scope, '/inspect');
  assert.equal(store.getSnapshot().view.focus, '/inspect/flows');
  assert.equal(layoutOf(store.getSnapshot().graph, '/inspect').type, 'pane');
});

test('restoring a file that differs only in viewer state is still one undo step', () => {
  const { store } = make();
  const pane = paneOf(store.getSnapshot());
  const original = store.hash();
  const graph = JSON.parse(JSON.stringify(store.getSnapshot().graph));
  assert.equal(store.runLine('c3d.mode rotate').ok, true);
  assert.equal(
    store.dispatch({ name: 'c3d.restore', args: { graph } }).ok,
    true
  );
  assert.equal(editorView(store.getSnapshot(), pane).mode, undefined);
  assert.equal(store.runLine('undo').ok, true);
  assert.equal(editorView(store.getSnapshot(), pane).mode, 'rotate');
  assert.ok(sceneOf(store.getSnapshot(), pane));
  assert.equal(store.runLine('redo').ok, true);
  assert.equal(store.hash(), original);
});

test('a modeling edit recreates the player at the saved frame and playback state', () => {
  const { store } = make();
  const pane = paneOf(store.getSnapshot());
  const create = () => {
    const scene = fromStorageGraph(sceneOf(store.getSnapshot(), pane));
    assert.ok('value' in scene);
    return new Constructive3DPlayer(scene.value, {
      renderer: { render() {} },
      scheduler: { request: () => 1, cancel() {} },
    });
  };
  const before = create();
  before.seek(42);
  before.play();
  const saved = playbackOf(before);
  before.dispose();
  assert.equal(
    store.dispatch({ name: 'c3d.view', args: { viewer: saved } }).ok,
    true
  );
  assert.equal(store.runLine('c3d.edit "m 1 0 0" --path /obj/block').ok, true);
  const after = create();
  try {
    restorePlayback(
      after,
      editorView(store.getSnapshot(), pane).viewer as typeof saved
    );
    assert.equal(after.getFrame(), 42);
    assert.equal(after.isPlaying, true);
    restorePlayback(after, { frame: 20, playing: false });
    assert.equal(after.getFrame(), 20);
    assert.equal(after.isPlaying, false);
  } finally {
    after.dispose();
  }
});

test('workspace save and file capture flush the live playback frame before taking a snapshot', () => {
  const { store, persistence } = make();
  const pane = paneOf(store.getSnapshot());
  const compiled = fromStorageGraph(sceneOf(store.getSnapshot(), pane));
  assert.ok('value' in compiled);
  const player = new Constructive3DPlayer(compiled.value, {
    renderer: { render() {} },
    scheduler: { request: () => 1, cancel() {} },
  });
  const stop = store.beforeCapture(() => {
    store.dispatch({
      name: 'c3d.view',
      args: { viewer: playbackOf(player) },
    });
  });
  try {
    player.seek(42);
    player.play();
    assert.equal(store.runLine('workspace.save playing').ok, true);
    const saved = restored(JSON.parse(persistence.load('playing')));
    assert.deepEqual(editorView(saved, pane).viewer, {
      frame: 42,
      playing: true,
    });
    player.seek(84);
    assert.deepEqual(editorView(store.capture(), pane).viewer, {
      frame: 84,
      playing: true,
    });
    stop();
    player.seek(100);
    assert.deepEqual(editorView(store.capture(), pane).viewer, {
      frame: 84,
      playing: true,
    });
  } finally {
    stop();
    player.dispose();
  }
});

test('replacing the scene clears the selection and saved camera', () => {
  const { store } = make();
  const pane = () => paneOf(store.getSnapshot());
  assert.equal(store.runLine('c3d.select --path /obj/sphere').ok, true);
  assert.equal(
    store.dispatch({ name: 'c3d.view', args: { viewer: { camera: 'x' } } }).ok,
    true
  );
  assert.equal(
    store.dispatch({
      name: 'c3d.source',
      args: { text: 'add cube\nname changed' },
    }).ok,
    true
  );
  const view = editorView(store.getSnapshot(), pane());
  assert.equal(view.selection, '');
  assert.equal(view.viewer, null);
});
