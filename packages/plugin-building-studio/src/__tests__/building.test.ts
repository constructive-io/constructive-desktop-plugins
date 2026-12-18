import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createWorkspaceStore,
  nodeAt,
  type PaneDefinition,
  propsOf,
  type WorkspaceExtension,
} from '@constructive-desktop/plugin-workspace/kit';
import { evaluateFrame } from '@constructive-3d/core';
import {
  buildingCommands,
  buildingDefinitions,
  buildingLayouts,
  buildingOf,
  buildingSelection,
  KINDS,
  report,
} from '../commands.ts';
import {
  area,
  buildingProps,
  footprint,
  openings,
  PLANS,
  roofOf,
  summary,
} from '../model.ts';
import { compileBuilding } from '../scene.ts';

const extension: WorkspaceExtension = {
  id: 'building',
  commands: buildingCommands,
  layouts: buildingLayouts,
  definitions: buildingDefinitions,
  selection: buildingSelection,
  panes: Object.fromEntries(
    Object.values(KINDS).map((k) => [k, {} as PaneDefinition])
  ),
};
const makeStore = () => {
  const store = createWorkspaceStore({ extensions: [extension] });
  assert.equal(store.runLine('layout building-studio').ok, true);
  return store;
};
const defaults = propsOf(
  { name: 'spec', type: 'building:spec' },
  buildingProps
);

test('every plan is one closed outline inside its width and depth', () => {
  for (const plan of PLANS)
    for (const seed of plan === 'lsystem' ? [0, 1, 2, 3, 7, 42, 999] : [1]) {
      const b = { ...defaults, plan, seed };
      const points = footprint(b);
      assert.ok(points.length >= 4, plan);
      assert.ok(area(points) > 0 && area(points) <= b.width * b.depth + 1e-6);
      for (const [x, y] of points) {
        assert.ok(Math.abs(x) <= b.width / 2 + 1e-6);
        assert.ok(Math.abs(y) <= b.depth / 2 + 1e-6);
      }
      // Each corner is used once: the outline never crosses itself.
      assert.equal(new Set(points.map(String)).size, points.length);
      assert.deepEqual(footprint(b), points);
    }
  assert.equal(area(footprint({ ...defaults, plan: 'rectangle' })), 24 * 18);
  assert.notDeepEqual(
    footprint({ ...defaults, plan: 'lsystem', seed: 1 }),
    footprint({ ...defaults, plan: 'lsystem', seed: 2 })
  );
});

test('the schedule follows floors, walls and windows', () => {
  const b = { ...defaults, plan: 'rectangle' as const, floors: 4 };
  const s = summary(b);
  assert.equal(s.height, 4 * b.floorHeight);
  assert.equal(s.grossArea, 4 * 24 * 18);
  assert.equal(s.perimeter, 2 * (24 + 18));
  const windows = s.lines.find((line) => line.ifc === 'IfcWindow');
  assert.equal(windows.count, openings(b).length * 4);
  assert.ok(s.glazing > 0 && s.glazing < 1);
  assert.equal(summary({ ...b, floors: 8 }).grossArea, s.grossArea * 2);
  assert.equal(roofOf({ ...b, roof: 'gable' }), 'gable');
  assert.equal(roofOf({ ...b, roof: 'gable', plan: 'l' }), 'flat');
  const roof = (r: 'flat' | 'gable') =>
    summary({ ...b, roof: r }).lines.find((line) => line.ifc === 'IfcRoof')
      .quantity;
  assert.equal(roof('flat'), 24 * 18);
  // Two slopes 18.8 m long, each rising 5.4 m over a 12.4 m run.
  assert.equal(roof('gable'), 2 * 18.8 * Math.hypot(12.4, 5.4));
  assert.match(report(b), /IfcSlab/);
});

test('Constructive3D evaluates every plan and roof as a scene', () => {
  for (const plan of PLANS)
    for (const roof of ['flat', 'gable', 'hip'] as const) {
      const compiled = compileBuilding({ ...defaults, plan, roof });
      assert.ok('value' in compiled, JSON.stringify(compiled));
      const frame = evaluateFrame(compiled.value, 0);
      assert.ok('value' in frame, JSON.stringify(frame));
    }
});

test('the building is one sparse FBP node with undo, save and reload', () => {
  const store = makeStore();
  assert.deepEqual(store.issues(), []);
  assert.deepEqual(buildingOf(store.getSnapshot()), defaults);
  assert.equal(store.runLine('building.set --floors 12 --plan u').ok, true);
  const node = nodeAt(store.getSnapshot().graph, '/building/spec');
  assert.equal(node.type, 'building:spec');
  assert.deepEqual(node.props.map((p) => p.name).sort(), ['floors', 'plan']);
  const b = buildingOf(store.getSnapshot());
  assert.equal(b.floors, 12);
  assert.equal(b.plan, 'u');
  assert.equal(store.dispatch({ name: 'undo' }).ok, true);
  assert.equal(buildingOf(store.getSnapshot()).floors, defaults.floors);
  assert.equal(store.dispatch({ name: 'redo' }).ok, true);
  assert.equal(store.runLine('save tower').ok, true);
  store.runLine('building.reset');
  assert.deepEqual(buildingOf(store.getSnapshot()), defaults);
  assert.equal(store.runLine('load tower').ok, true);
  assert.deepEqual(buildingOf(store.getSnapshot()), b);
  const restored = createWorkspaceStore({
    extensions: [extension],
    initial: JSON.parse(JSON.stringify(store.getSnapshot())),
  });
  assert.deepEqual(buildingOf(restored.getSnapshot()), b);
  assert.deepEqual(restored.issues(), []);
});

test('values outside the allowed range leave the building unchanged', () => {
  const store = makeStore();
  const hash = store.hash();
  for (const args of [
    { floors: 0 },
    { floors: 2.5 },
    { plan: 'circle' },
    { width: 1000 },
    { roof: 'dome' },
  ])
    assert.equal(store.dispatch({ name: 'building.set', args }).ok, false);
  assert.equal(store.hash(), hash);
});

test('the building shows in the shared Inspector and edits through it', () => {
  const store = makeStore();
  // Only where a building pane is shown, and before any layout the
  // building still reads as the defaults.
  const empty = createWorkspaceStore({ extensions: [extension] });
  assert.equal(buildingSelection(empty.getSnapshot()), null);
  assert.deepEqual(buildingOf(empty.getSnapshot()), defaults);
  const selected = buildingSelection(store.getSnapshot());
  assert.equal(selected.params.find((p) => p.name === 'floors').value, 6);
  assert.equal(store.dispatch(selected.set('floors', 9)).ok, true);
  assert.equal(buildingOf(store.getSnapshot()).floors, 9);
});
