import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createWorkspaceStore,
  type PaneDefinition,
  type WorkspaceExtension,
} from '@constructive-desktop/plugin-workspace/kit';
import { Heightfield, evaluateFrame } from '@constructive-3d/core';
import { Constructive3DPlayer } from '@constructive-3d/threejs';
import {
  depthCommands,
  depthDefinitions,
  depthLayouts,
  KINDS,
  mapOf,
  previewOf,
  finishStroke,
  depthTransient,
} from '../commands.ts';
import { checkedMap, fit, heightGrid, initialMap, paint } from '../field.ts';
import { compileMap } from '../scene.ts';

const extension: WorkspaceExtension = {
  id: 'depth',
  commands: depthCommands,
  layouts: depthLayouts,
  definitions: depthDefinitions,
  transient: depthTransient,
  panes: Object.fromEntries(
    Object.values(KINDS).map((k) => [k, {} as PaneDefinition])
  ),
};
const makeStore = () => {
  const store = createWorkspaceStore({ extensions: [extension] });
  assert.equal(store.runLine('layout depth-paint').ok, true);
  return store;
};

test('one sparse stroke is continuous, bounded and immutable, with one undo step', () => {
  const store = makeStore();
  const before = mapOf(store.getSnapshot());
  const hash = store.hash();
  assert.equal(
    store.dispatch({
      name: 'depth.stroke',
      args: {
        points: [
          [0.1, 0.5],
          [0.9, 0.5],
        ],
      },
    }).ok,
    true
  );
  const after = mapOf(store.getSnapshot());
  assert.notEqual(store.hash(), hash);
  assert.ok(before.samples.every((n) => n === 0));
  for (let x = 5; x < 44; x++) assert.ok(after.samples[24 * 49 + x] > 0);
  assert.ok(after.samples.every((n) => n >= 0 && n <= 1));
  assert.equal(after.samples[0], 0);
  assert.equal(store.runLine('undo').ok, true);
  assert.deepEqual(mapOf(store.getSnapshot()), before);
  assert.equal(store.runLine('redo').ok, true);
  assert.deepEqual(mapOf(store.getSnapshot()), after);
});

test('the map saves as typed FBP data and reloads with its panes and elevation range', () => {
  const store = makeStore();
  store.runLine('depth.configure --low -2 --high 10');
  store.dispatch({ name: 'depth.stroke', args: { points: [[0.5, 0.5]] } });
  const map = mapOf(store.getSnapshot());
  assert.deepEqual(store.issues(), []);
  assert.equal(store.runLine('save painted').ok, true);
  store.runLine('depth.clear');
  assert.equal(store.runLine('load painted').ok, true);
  assert.deepEqual(mapOf(store.getSnapshot()), map);
  const restored = createWorkspaceStore({
    extensions: [extension],
    initial: JSON.parse(JSON.stringify(store.getSnapshot())),
  });
  assert.deepEqual(mapOf(restored.getSnapshot()), map);
  assert.equal(
    heightGrid(map).heights[24 * 49 + 24],
    fit(map.samples[24 * 49 + 24], -2, 10)
  );
});

test('invalid data and command arguments leave the previous map intact', () => {
  const store = makeStore();
  const hash = store.hash();
  for (const command of [
    { name: 'depth.stroke', args: { points: [[NaN, 0]] } },
    { name: 'depth.stroke', args: { points: [[-1, 0]] } },
    { name: 'depth.configure', args: { low: 8, high: 2 } },
    { name: 'depth.configure', args: { radius: 0 } },
  ])
    assert.equal(store.dispatch(command).ok, false);
  assert.equal(store.hash(), hash);
  assert.throws(() => checkedMap({ ...initialMap(), samples: [0] }));
});

test('lower, flatten and smooth stay finite and never change distant samples', () => {
  const base = paint(initialMap(), [[0.5, 0.5]]);
  const i = 24 * 49 + 24;
  for (const brush of ['lower', 'flatten', 'smooth'] as const) {
    const result = paint({ ...base, brush }, [
      [0.5, 0.5],
      [0.55, 0.5],
    ]);
    assert.ok(
      result.samples.every((n) => Number.isFinite(n) && n >= 0 && n <= 1)
    );
    assert.equal(result.samples[0], 0);
    if (brush !== 'flatten') assert.ok(result.samples[i] < base.samples[i]);
  }
});

test('Constructive3D evaluates the painted terrain and reprojects a 2D path onto its rendered triangles', () => {
  const map = paint(initialMap(), [
    [0.25, 0.5],
    [0.75, 0.5],
  ]);
  const compiled = compileMap(map);
  assert.ok('value' in compiled, JSON.stringify(compiled));
  const evaluated = evaluateFrame(compiled.value, 0);
  assert.ok('value' in evaluated, JSON.stringify(evaluated));
  const terrain = evaluated.value.objects.find(
    (o) => o.path === '/obj/terrain'
  );
  assert.ok(terrain?.proceduralGeometry);
  const stroke = evaluated.value.objects.find((o) => o.path === '/obj/stroke');
  assert.ok(stroke?.proceduralGeometry);
  const geometry = stroke.proceduralGeometry as { vertices: number[][] };
  const field = new Heightfield(heightGrid(map));
  for (const [x, y, z] of geometry.vertices)
    assert.ok(Math.abs(y - field.sampleHeight(x, z) - 0.06) < 1e-7);
  assert.equal(field.sampleHeight(-10, -10), map.low);
  assert.ok(field.sampleHeight(0, 0) > map.low);
});

test('picked depth fits to world elevation, previews both panes, then commits one undo step', () => {
  const store = makeStore();
  store.runLine(
    'depth.configure --value 0.75 --brush level --strength 1 --low -2 --high 6'
  );
  const base = mapOf(store.getSnapshot());
  const points: [number, number][] = [
    [0.5, 0.5],
    [0.6, 0.5],
    [0.7, 0.5],
  ];
  for (let count = 1; count <= points.length; count++) {
    assert.equal(
      store.dispatch({
        name: 'depth.preview',
        args: { points: points.slice(0, count) },
      }).ok,
      true
    );
    assert.equal(previewOf(store.getSnapshot()).path.length, count);
  }
  assert.equal(mapOf(store.getSnapshot()), base);
  const preview = previewOf(store.getSnapshot());
  assert.equal(preview.samples[24 * 49 + 24], 0.75);
  assert.equal(heightGrid(preview).heights[24 * 49 + 24], 4);
  assert.deepEqual(store.issues(), []);
  assert.equal(finishStroke(store, base, points)?.ok, true);
  assert.deepEqual(mapOf(store.getSnapshot()), preview);
  store.runLine('undo');
  assert.deepEqual(previewOf(store.getSnapshot()), base);
  store.runLine('redo');
  assert.deepEqual(previewOf(store.getSnapshot()), preview);
  const next = mapOf(store.getSnapshot());
  store.dispatch({ name: 'depth.preview', args: { points: [[0.1, 0.1]] } });
  finishStroke(store, next, null);
  assert.equal(previewOf(store.getSnapshot()), next);
  store.dispatch({ name: 'depth.preview', args: { points } });
  store.runLine('depth.configure --value 0.1');
  assert.equal(finishStroke(store, next, points), null);
  assert.equal(mapOf(store.getSnapshot()).value, 0.1);
});

test('a manually inserted paint pane can commit its first stroke without a layout', () => {
  const store = createWorkspaceStore({ extensions: [extension] });
  assert.equal(store.runLine('insert right depth.paint --name paint').ok, true);
  const before = mapOf(store.getSnapshot());
  assert.equal(mapOf(store.getSnapshot()), before);
  assert.equal(finishStroke(store, before, [[0.5, 0.5]])?.ok, true);
  assert.ok(mapOf(store.getSnapshot()).samples[24 * 49 + 24] > 0);
  store.runLine('undo');
  assert.deepEqual(mapOf(store.getSnapshot()), before);
});

test('terminal JSON points paint the same grid as structured commands and reject malformed input', () => {
  const cli = makeStore(),
    api = makeStore();
  assert.equal(
    cli.runLine("depth.stroke --points '[[0.2,0.4],[0.8,0.6]]'").ok,
    true
  );
  api.dispatch({
    name: 'depth.stroke',
    args: {
      points: [
        [0.2, 0.4],
        [0.8, 0.6],
      ],
    },
  });
  assert.deepEqual(mapOf(cli.getSnapshot()), mapOf(api.getSnapshot()));
  const hash = cli.hash();
  assert.equal(cli.runLine("depth.stroke --points 'bad JSON'").ok, false);
  assert.equal(cli.runLine("depth.stroke --points '[[2,0]]'").ok, false);
  assert.equal(cli.hash(), hash);
});

test('the player initially renders through the overview camera above the flat terrain', () => {
  const compiled = compileMap(initialMap());
  assert.ok('value' in compiled);
  let renderedHeight = 0;
  const player = new Constructive3DPlayer(compiled.value, {
    renderer: {
      render(_scene, camera) {
        renderedHeight = camera.position.y;
      },
    },
  });
  try {
    assert.ok('value' in player.renderFrame(0));
    assert.ok(
      renderedHeight > 10,
      'the implicit default camera sits at y=0, edge-on to the map'
    );
  } finally {
    player.dispose();
  }
});

test('save/load and undo/redo never resurrect an in-flight stroke', () => {
  const store = makeStore();
  const base = mapOf(store.getSnapshot());
  const preview = () =>
    store.dispatch({ name: 'depth.preview', args: { points: [[0.5, 0.5]] } });
  preview();
  assert.notDeepEqual(previewOf(store.getSnapshot()), base);
  store.runLine('save unfinished');
  store.dispatch({ name: 'depth.preview' });
  store.runLine('load unfinished');
  assert.deepEqual(previewOf(store.getSnapshot()), base);
  preview();
  store.runLine('depth.configure --value 0.1');
  store.runLine('undo');
  assert.deepEqual(previewOf(store.getSnapshot()), base);
  store.runLine('redo');
  assert.equal(previewOf(store.getSnapshot()), mapOf(store.getSnapshot()));
  preview();
  store.dispatch({ name: 'depth.stroke', args: { points: [[0.2, 0.2]] } });
  store.runLine('undo');
  assert.equal(previewOf(store.getSnapshot()), mapOf(store.getSnapshot()));
});
