import {
  createWorkspaceStore,
  type PaneDefinition,
  type WorkspaceExtension,
} from '@constructive-desktop/plugin-workspace/kit';
import { validateGraph } from '@fbp/evaluator';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  CANVAS,
  flowOf,
  graphCommands,
  graphLayouts,
  graphSelection,
  ID,
} from '../commands.ts';
import { DEFINITIONS } from '../nodes.ts';

// The extension as the plugin registers it. The canvas needs a browser, so
// its kind stands in for it here.
const extension: WorkspaceExtension = {
  id: ID,
  panes: { [CANVAS]: {} as PaneDefinition },
  commands: graphCommands,
  layouts: graphLayouts,
  selection: graphSelection,
};

function flow(lines: string[]) {
  const store = createWorkspaceStore({ extensions: [extension] });
  for (const line of lines) {
    const result = store.runLine(line);
    assert.equal(
      result.ok,
      true,
      `${line}: ${result.ok === false && result.error.message}`
    );
  }
  return store;
}

const refused = (store: ReturnType<typeof flow>, line: string) => {
  const result = store.runLine(line);
  return result.ok === false ? result.error.message : null;
};

const ORDER = [
  'add-node number --name price',
  'param value 19.5',
  'add-node number --name quantity',
  'param value 3',
  'add-node math --name subtotal',
  'param op multiply',
  'connect price subtotal.a',
  'connect quantity subtotal.b',
];

test('commands build a flow that runs', () => {
  const store = flow([...ORDER, 'run']);
  assert.deepEqual(flowOf(store.getSnapshot()).values, {
    price: 19.5,
    quantity: 3,
    subtotal: 58.5,
  });
  assert.equal(store.log().at(-1).output.includes('subtotal = 58.5'), true);
});

test('the selected node is what other panes read, and they edit it by command', () => {
  const store = flow([...ORDER, 'run', 'select-node quantity']);
  const selected = store.selection();
  assert.equal(selected.title, 'quantity');
  assert.deepEqual(selected.params, [
    { name: 'value', value: 3, options: undefined },
  ]);
  assert.equal(selected.output, 3);

  assert.equal(store.dispatch(selected.set('value', 4)).ok, true);
  assert.equal(store.selection().output, null, 'an edit makes the run stale');
  store.runLine('run');
  assert.equal(flowOf(store.getSnapshot()).values.subtotal, 78);

  store.runLine('select-node subtotal');
  assert.deepEqual(store.selection().inputs, [
    { name: 'a', from: 'price' },
    { name: 'b', from: 'quantity' },
  ]);
});

test('a node change undoes like a pane change', () => {
  const store = flow([...ORDER, 'add-node output']);
  assert.equal(flowOf(store.getSnapshot()).graph.nodes.length, 4);
  store.runLine('undo');
  assert.equal(flowOf(store.getSnapshot()).graph.nodes.length, 3);
  assert.equal(store.selection().title, 'subtotal');
  store.runLine('redo');
  assert.equal(store.selection().title, 'output1');
});

test('removing a node removes its wires', () => {
  const store = flow([...ORDER, 'remove-node price']);
  assert.deepEqual(
    flowOf(store.getSnapshot()).graph.edges.map((edge) => edge.src.node),
    ['quantity']
  );
});

test('commands that would break the flow are refused', () => {
  const store = flow(ORDER);
  assert.match(refused(store, 'add-node number --name price'), /already/);
  assert.match(refused(store, 'add-node widget'), /type/);
  assert.match(refused(store, 'connect subtotal price'), /no input/);
  assert.match(refused(store, 'connect price subtotal.c'), /no input "c"/);
  assert.match(refused(store, 'connect subtotal subtotal.a'), /loop/);
  assert.match(refused(store, 'param op power'), /one of/);
  assert.match(refused(store, 'param value many --node price'), /number/);
  assert.match(refused(store, 'select-node nothing'), /no node/);
  assert.match(refused(store, 'connect price subtotal.'), /node\.input/);
  assert.match(refused(store, 'connect price subtotal.a.x'), /node\.input/);
  assert.match(refused(store, 'disconnect subtotal.a.x'), /Nothing/);
  assert.equal(flowOf(store.getSnapshot()).graph.edges.length, 2);
});

test('a run that cannot finish is refused and says why', () => {
  const store = flow([
    ...ORDER,
    'param op divide',
    'param value 0 --node quantity',
    'add-node format --name label',
  ]);
  assert.match(refused(store, 'param decimals 101'), /0 to 100/);
  assert.match(refused(store, 'param decimals 1.5'), /whole number/);
  assert.match(refused(store, 'run'), /subtotal has no finite result/);
  assert.equal(flowOf(store.getSnapshot()).values, null);
});

test('a node named like a built-in property still runs', () => {
  const store = flow([
    'add-node number --name constructor',
    'param value 4',
    'run',
  ]);
  assert.equal(flowOf(store.getSnapshot()).values.constructor, 4);
});

test('selecting the selected node is not an undo step', () => {
  const store = flow([
    ...ORDER,
    'move-node subtotal 300 300',
    'select-node subtotal',
    'undo',
  ]);
  const { nodes } = flowOf(store.getSnapshot()).graph;
  assert.equal(nodes.find((n) => n.name === 'subtotal').meta.x, 24);
});

test('the flow saves and loads with the workspace as a valid FBP graph', () => {
  const store = flow(['layout graph', 'save priced', 'clear-graph']);
  assert.equal(flowOf(store.getSnapshot()).graph.nodes.length, 0);
  store.runLine('load priced');
  const { graph, values, selected } = flowOf(store.getSnapshot());
  assert.equal(values.result, '$58.50');
  assert.equal(selected, 'subtotal');
  assert.deepEqual(validateGraph(graph, { definitions: DEFINITIONS }), []);
  assert.deepEqual(validateGraph(store.getSnapshot().graph), []);
});

test('a node stores only the properties that differ from their defaults', () => {
  const store = flow(['add-node format --name label', 'param prefix "$"']);
  const stored = () => flowOf(store.getSnapshot()).graph.nodes[0].props ?? [];
  assert.deepEqual(stored(), [{ name: 'prefix', type: 'string', value: '$' }]);
  assert.deepEqual(store.selection().params, [
    { name: 'prefix', value: '$', options: undefined },
    { name: 'suffix', value: '', options: undefined },
    { name: 'decimals', value: 2, options: undefined },
  ]);
  store.runLine('param prefix ""');
  assert.deepEqual(stored(), []);
  store.runLine('param prefix 4');
  assert.equal(store.selection().params[0].value, '4');
});
