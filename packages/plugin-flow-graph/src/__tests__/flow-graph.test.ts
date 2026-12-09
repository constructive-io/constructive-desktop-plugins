import {
  createWorkspaceStore,
  layoutOf,
  memoryPersistence,
  nodeAt,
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
import { nodeDefinitions } from '../nodes.ts';

// The extension as the plugin registers it. The canvas needs a browser, so
// its kind stands in for it here.
const extension: WorkspaceExtension = {
  id: ID,
  panes: { [CANVAS]: {} as PaneDefinition },
  commands: graphCommands,
  layouts: graphLayouts,
  selection: graphSelection,
  definitions: nodeDefinitions,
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
  'add-node const:number --name price',
  'param value 19.5',
  'add-node const:number --name quantity',
  'param value 3',
  'add-node math:multiply --name subtotal',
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
  const store = flow([...ORDER, 'add-node workspace:output']);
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
  assert.match(refused(store, 'add-node const:number --name price'), /already/);
  assert.match(refused(store, 'add-node widget'), /type/);
  assert.match(refused(store, 'connect subtotal price'), /no input/);
  assert.match(refused(store, 'connect price subtotal.c'), /no input "c"/);
  assert.match(refused(store, 'connect subtotal subtotal.a'), /loop/);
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
    'add-node math:divide --name each',
    'connect subtotal each.a',
    'connect quantity each.b',
    'param value 0 --node quantity',
    'add-node workspace:format --name label',
  ]);
  assert.match(refused(store, 'param decimals 101'), /0 to 100/);
  assert.match(refused(store, 'param decimals 1.5'), /whole number/);
  assert.match(refused(store, 'run'), /cannot divide by zero/);
  assert.equal(flowOf(store.getSnapshot()).values, null);
});

test('a node named like a built-in property still runs', () => {
  const store = flow([
    'add-node const:number --name constructor',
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
  const persistence = memoryPersistence();
  const store = createWorkspaceStore({ extensions: [extension], persistence });
  for (const line of ['layout graph', 'save priced', 'clear-graph'])
    assert.equal(store.runLine(line).ok, true, line);
  assert.equal(flowOf(store.getSnapshot()).graph.nodes.length, 0);
  store.runLine('load priced');
  const { graph } = flowOf(store.getSnapshot());
  assert.deepEqual(
    validateGraph(graph, { definitions: nodeDefinitions() }),
    []
  );
  // The whole workspace is one graph whose every node is of a known type.
  assert.deepEqual(store.issues(), []);
  assert.deepEqual(
    validateGraph(store.getSnapshot().graph, {
      definitions: store.definitions(),
    }),
    []
  );
  store.runLine('run');
  assert.equal(flowOf(store.getSnapshot()).values.result, '$58.50');
});

test('the flow is a folder of the workspace, and what is shown is in its context', () => {
  const persistence = memoryPersistence();
  const store = createWorkspaceStore({ extensions: [extension], persistence });
  for (const line of [...ORDER, 'run', 'save priced'])
    assert.equal(store.runLine(line).ok, true, line);
  const { graph } = store.getSnapshot();
  assert.equal(nodeAt(graph, '/graph/price').props[0].value, 19.5);
  assert.equal(graph.meta, undefined);
  // What is selected and the last results are props of /workspace/graph.
  assert.deepEqual(nodeAt(graph, '/workspace/graph').props, [
    { name: 'selected', type: 'json', value: 'subtotal' },
    {
      name: 'values',
      type: 'json',
      value: { price: 19.5, quantity: 3, subtotal: 58.5 },
    },
  ]);
  // The saved text is the graph alone, and it brings all of it back.
  const saved = JSON.parse(persistence.load('priced'));
  assert.deepEqual(Object.keys(saved), ['name', 'context', 'nodes', 'edges']);
  store.runLine('clear-graph');
  store.runLine('load priced');
  assert.equal(store.selection().title, 'subtotal');
  assert.equal(flowOf(store.getSnapshot()).values.subtotal, 58.5);
});

test('selecting and running are not undo steps, and pane commands leave the flow alone', () => {
  const store = flow([...ORDER, 'run', 'select-node price', 'undo']);
  assert.equal(flowOf(store.getSnapshot()).graph.edges.length, 1);
  assert.match(refused(store, 'close /graph/price'), /not a pane/);
  assert.match(refused(store, 'enter /graph'), /not a pane/);
  assert.match(
    refused(store, 'insert right terminal --anchor /graph/price'),
    /No group/
  );
  // Another layout replaces the panes and keeps the flow.
  store.runLine('layout grid');
  assert.equal(flowOf(store.getSnapshot()).graph.nodes.length, 3);
  // A pane asked to take the folder's name gets another one.
  store.runLine('insert right terminal --name graph');
  assert.equal(
    nodeAt(store.getSnapshot().graph, '/graph').type,
    'workspace:folder'
  );
  assert.equal(flowOf(store.getSnapshot()).graph.nodes.length, 3);
});

test('a node stores only the properties that differ from their defaults', () => {
  const store = flow([
    'add-node workspace:format --name label',
    'param prefix "$"',
  ]);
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

test('a parameter can take its value from another node, with no wire stored', () => {
  const persistence = memoryPersistence();
  const store = createWorkspaceStore({ extensions: [extension], persistence });
  for (const line of [
    'add-node const:number --name price',
    'param value 19.5',
    'add-node const:number --name copy',
    'refer copy.value price',
    'add-node workspace:format --name label',
    'refer label.prefix price',
    'run',
    'save bound',
  ])
    assert.equal(store.runLine(line).ok, true, line);
  const { graph, values } = flowOf(store.getSnapshot());
  assert.deepEqual(graph.edges, []);
  assert.deepEqual(nodeAt(store.getSnapshot().graph, '/graph/copy').props, [
    { name: 'value', type: 'number', value: { ref: '/graph/price' } },
  ]);
  assert.deepEqual(values, { price: 19.5, copy: 19.5, label: '19.5' });
  assert.deepEqual(
    validateGraph(graph, { definitions: nodeDefinitions() }),
    []
  );

  // The other panes see where the value comes from.
  store.runLine('select-node copy');
  assert.deepEqual(store.selection().params, [
    { name: 'value', value: '@/graph/price' },
  ]);
  assert.deepEqual(store.selection().inputs, [
    { name: 'value', from: 'price' },
  ]);

  // The reference follows the node it names and loads with the workspace.
  store.runLine('param value 2 --node price');
  store.runLine('load bound');
  store.runLine('run');
  assert.equal(flowOf(store.getSnapshot()).values.copy, 19.5);

  // Setting a value replaces the reference.
  store.runLine('param value 4 --node copy');
  store.runLine('run');
  assert.equal(flowOf(store.getSnapshot()).values.copy, 4);
});

test('a reference cannot loop, fit the wrong type or outlive its node', () => {
  const store = flow([
    ...ORDER,
    'add-node workspace:format --name label',
    'refer label.decimals quantity',
    'connect subtotal label',
    'run',
  ]);
  assert.equal(flowOf(store.getSnapshot()).values.label, '58.500');
  // Completion offers what the command takes: node.parameter, then a node.
  const refer = graphCommands.find((spec) => spec.name === 'graph.refer');
  const offered = (arg: string) =>
    refer.complete(arg, store.getSnapshot()).map((s) => s.value);
  assert.ok(offered('to').includes('label.decimals'));
  assert.equal(offered('to').includes('label'), false);
  assert.ok(offered('from').includes('quantity'));
  assert.match(refused(store, 'refer price.value label'), /loop/);
  assert.match(refused(store, 'refer price.value price'), /loop/);
  assert.match(refused(store, 'refer label.nope price'), /no parameter/);
  assert.match(refused(store, 'refer label price'), /node\.parameter/);
  assert.match(refused(store, 'refer label.decimals nope'), /no node/);
  // The value a reference gives is checked like one that is typed.
  store.runLine('param value 2.5 --node quantity');
  assert.match(refused(store, 'run'), /decimals must be a whole number/);
  // Removing the node a parameter refers to puts it back to its default.
  store.runLine('remove-node quantity');
  assert.deepEqual(nodeAt(store.getSnapshot().graph, '/graph/label').props, []);
  store.runLine('run');
  assert.equal(flowOf(store.getSnapshot()).values.label, '0.00');
});

test('a parameter can refer to a value kept outside the flow', () => {
  const store = flow([
    'layout graph',
    'add-node workspace:format --name where',
    'refer where.prefix /workspace.focus',
    'run',
  ]);
  // The flow reads the pane in use from the workspace context.
  assert.equal(flowOf(store.getSnapshot()).values.where, '/canvas');
  assert.deepEqual(flowOf(store.getSnapshot()).graph.edges.length, 4);
  store.runLine('focus /commands');
  store.runLine('run');
  assert.equal(flowOf(store.getSnapshot()).values.where, '/commands');
  assert.match(refused(store, 'refer where.prefix /nowhere.focus'), /no value/);
  // A node of the flow is referred to by name, so it is wired and ordered.
  assert.match(
    refused(store, 'refer where.prefix /graph/price.value'),
    /Name the node/
  );
  assert.match(
    refused(store, 'refer where.prefix //graph/price.value'),
    /no value/
  );
  // A value of the wrong type is refused when the flow runs.
  store.runLine('refer where.decimals /workspace.focus');
  assert.match(refused(store, 'run'), /decimals must be a number/);
});

test('text wired into a number input is refused, not joined', () => {
  const store = flow([
    'add-node const:number --name price',
    'param value 2',
    'add-node workspace:format --name label',
    'connect price label',
    'add-node math:add --name total',
    'connect label total.a',
    'connect price total.b',
  ]);
  assert.match(refused(store, 'run'), /total takes a number at a/);
});

test('a command node changes the workspace when the flow runs', () => {
  const store = flow([
    `insert right ${CANVAS} --name canvas`,
    'split column terminal --name commands',
    'focus /canvas',
    'add-node const:number --name share',
    'param value 3',
    'add-node workspace:command --name resize',
    'param line "set sizes {in},1 --target /split1"',
    'connect share resize',
    'add-node const:number --name wanted',
    'param value 0',
    'add-node workspace:command --name open',
    'param line "insert right log --name notes --anchor /commands"',
    'connect wanted open.when',
  ]);
  const sizes = () => {
    const root = layoutOf(store.getSnapshot().graph, '/');
    return root?.type === 'split' ? root.sizes : null;
  };
  const before = store.hash();
  const ran = store.runLine('run');
  assert.equal(ran.ok, true, ran.ok === false ? ran.error.message : '');
  assert.match(ran.ok && ran.output, /ran: set sizes 3,1 --target \/split1/);
  assert.deepEqual(sizes(), [3, 1]);
  // The node's value is the command it gave; one whose `when` is 0 gives none.
  const { values } = flowOf(store.getSnapshot());
  assert.equal(values.resize, 'set sizes 3,1 --target /split1');
  assert.equal(values.open, null);
  assert.ok(!nodeAt(store.getSnapshot().graph, '/notes'));
  // The run and what it changed are one undo step.
  store.runLine('undo');
  assert.equal(store.hash(), before);

  // With `when` set, the flow opens a pane.
  store.runLine('param value 1 --node wanted');
  assert.equal(store.runLine('run').ok, true);
  assert.equal(nodeAt(store.getSnapshot().graph, '/notes').name, 'notes');

  // A command that gave nothing switches off the one it is wired to.
  store.runLine('param value 0 --node wanted');
  store.runLine('add-node workspace:command --name after');
  store.runLine('param line "insert right log --name more"');
  store.runLine('connect open after.when');
  assert.equal(store.runLine('run').ok, true);
  assert.equal(flowOf(store.getSnapshot()).values?.after, null);
  assert.ok(!nodeAt(store.getSnapshot().graph, '/more'));
  store.runLine('remove-node after');
  store.runLine('param value 1 --node wanted');

  // Typed in the terminal, false is false.
  store.runLine('param when false --node resize');
  assert.equal(store.runLine('run').ok, true);
  assert.equal(flowOf(store.getSnapshot()).values?.resize, null);
  store.runLine('param when true --node resize');
  store.runLine('add-node workspace:format --name off');
  store.runLine('param prefix false');
  const wired = store.runLine('connect off resize.when');
  assert.equal(wired.ok, true, wired.ok === false ? wired.error.message : '');
  assert.equal(store.runLine('run').ok, true);
  assert.equal(flowOf(store.getSnapshot()).values?.resize, null);
  store.runLine('remove-node off');

  // A refused command refuses the run and leaves the workspace as it was.
  store.runLine('param line "close /nowhere" --node open');
  const kept = store.hash();
  assert.match(refused(store, 'run'), /close \/nowhere/);
  assert.equal(store.hash(), kept);
  store.runLine('param line "run" --node open');
  assert.match(refused(store, 'run'), /cannot run "run"/);
  store.runLine('param line "undo" --node open');
  assert.match(refused(store, 'run'), /cannot run "undo"/);
  // Quoted or as JSON, it is still the same command.
  store.runLine(`param line '"run"' --node open`);
  assert.match(refused(store, 'run'), /cannot run/);
  store.runLine(`param line '{"name":"graph.run"}' --node open`);
  assert.match(refused(store, 'run'), /cannot run/);
  store.runLine(`param line '{"name":"history.undo"}' --node open`);
  assert.match(refused(store, 'run'), /cannot run/);
  // Or after another command on the same line.
  store.runLine('param line "panes; run" --node open');
  assert.match(refused(store, 'run'), /cannot run "panes; run"/);
  assert.deepEqual(
    validateGraph(flowOf(store.getSnapshot()).graph, {
      definitions: nodeDefinitions(),
    }),
    []
  );
});

test('the control layout is a flow that lays out its own panes', () => {
  const store = flow(['layout control']);
  assert.equal(nodeAt(store.getSnapshot().graph, '/notes').name, 'notes');
});
