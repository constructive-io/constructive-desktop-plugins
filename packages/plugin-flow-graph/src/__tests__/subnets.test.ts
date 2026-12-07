import {
  createWorkspaceStore,
  memoryPersistence,
  nodeAt,
  type PaneDefinition,
  type Json,
  keysOf,
  paletteItems,
  paramsLayout,
  refOf,
  searchPalette,
  type WorkspaceExtension,
  GRAPH_INPUT,
  GRAPH_OUTPUT,
  GRAPH_PROP,
  SUBNET as SUBNET_TYPE,
} from '@constructive-desktop/plugin-workspace/kit';
import type { Graph, Node } from '@fbp/types';
import { evaluate, validateGraph } from '@fbp/evaluator';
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
import { kitchenSink } from '../../../plugin-flows/src/kitchen-sink.ts';
import {
  evaluate as valuesOf,
  nodeDefinitions,
  registerNodeType,
  typeId,
} from '../nodes.ts';

// A node type a plugin adds, of its own category: one with a menu, which
// none of FBP's has.
registerNodeType({
  context: 'js',
  category: 'shop',
  name: 'calc',
  description: 'Adds, subtracts or multiplies two numbers.',
  inputs: [
    { name: 'a', type: 'number', optional: true },
    { name: 'b', type: 'number', optional: true },
  ],
  outputs: [{ name: 'value', type: 'number' }],
  props: [
    {
      name: 'op',
      type: 'string',
      default: 'add',
      options: ['add', 'subtract', 'multiply'],
    },
  ],
  impl: ({ a = 0, b = 0 }, { op }) => ({
    value: op === 'subtract' ? a - b : op === 'multiply' ? a * b : a + b,
  }),
});

// A showcase of subnets. Every test starts from the same order:
//   subtotal = price 19.5 x quantity 3 = 58.5
//   tax      = subtotal x rate 0.2     = 11.7
//   total    = subtotal + tax          = 70.2
//   label    = "$" and total           = "$70.20"
// and puts tax, rate, total and label together as the subnet "pricing".
const extension: WorkspaceExtension = {
  id: ID,
  panes: { [CANVAS]: {} as PaneDefinition },
  commands: graphCommands,
  layouts: graphLayouts,
  selection: graphSelection,
  definitions: nodeDefinitions,
};

function flow(lines: string[], persistence = memoryPersistence()) {
  const store = createWorkspaceStore({ extensions: [extension], persistence });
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

const FLAT = [
  'add-node const:number --name price',
  'param value 19.5',
  'add-node const:number --name quantity',
  'param value 3',
  'add-node math:multiply --name subtotal',
  'connect price subtotal.a',
  'connect quantity subtotal.b',
  'add-node shop:calc --name tax',
  'param op multiply',
  'connect subtotal tax.a',
  'add-node const:number --name rate',
  'param value 0.2',
  'connect rate tax.b',
  'add-node shop:calc --name total',
  'connect subtotal total.a',
  'connect tax total.b',
  'add-node workspace:format --name label',
  'param prefix "$"',
  'connect total label',
  'add-node workspace:output --name result',
  'connect label result',
];

const SUBNET = [...FLAT, 'subnet pricing --nodes tax,rate,total,label'];

const PROMOTED = [
  ...SUBNET,
  'dive pricing',
  'promote rate.value --as rate --label "Tax rate" --group Tax --min 0 --max 1',
  'promote label.prefix --as currency --label Currency --group Display --row money',
  'promote label.decimals --as decimals --label Decimals --group Display --row money',
  'surface',
];

const values = (store: ReturnType<typeof flow>) => {
  store.runLine('run');
  return flowOf(store.getSnapshot()).values ?? {};
};

test('nodes put together in a subnet compute what they did apart', () => {
  assert.equal(values(flow(FLAT)).result, '$70.20');

  const store = flow(SUBNET);
  const { graph, selected } = flowOf(store.getSnapshot());
  // The four nodes are one node now, and it is the selected one.
  assert.deepEqual(
    graph.nodes.map((n) => n.name),
    ['price', 'quantity', 'subtotal', 'result', 'pricing']
  );
  assert.equal(selected, 'pricing');
  // The wires that crossed its edge go to the subnet instead.
  assert.deepEqual(
    graph.edges.filter(
      (e) => e.src.node === 'pricing' || e.dst.node === 'pricing'
    ),
    [
      {
        src: { node: 'subtotal', port: 'product' },
        dst: { node: 'pricing', port: 'subtotal' },
      },
      {
        src: { node: 'pricing', port: 'out' },
        dst: { node: 'result', port: 'in' },
      },
    ]
  );

  const after = values(store);
  assert.equal(after.result, '$70.20');
  assert.equal(after.pricing, '$70.20');
  // A node inside is named by its path.
  assert.equal(Number(after['pricing/tax']).toFixed(4), '11.7000');
  assert.equal(after['pricing/input_subtotal'], 58.5);
});

test('a subnet is a node of the workspace tree with its boundary inside it', () => {
  const store = flow(SUBNET);
  const { graph } = store.getSnapshot();
  const pricing = nodeAt(graph, '/graph/pricing');
  assert.equal(pricing?.type, SUBNET_TYPE);
  // Its input and output are not stored on it: they are nodes inside it.
  assert.deepEqual(Object.keys(pricing ?? {}).sort(), [
    'edges',
    'meta',
    'name',
    'nodes',
    'type',
  ]);
  assert.equal(pricing?.props, undefined);
  assert.equal(
    nodeAt(graph, '/graph/pricing/input_subtotal')?.type,
    GRAPH_INPUT
  );
  assert.equal(nodeAt(graph, '/graph/pricing/output_out')?.type, GRAPH_OUTPUT);
  assert.equal(nodeAt(graph, '/graph/pricing/tax')?.type, 'shop:calc');
  assert.equal(nodeAt(graph, '/graph/tax'), undefined);
});

test('diving into a subnet makes commands act inside it, and is not an undo step', () => {
  const store = flow([...SUBNET, 'dive pricing']);
  assert.deepEqual(
    flowOf(store.getSnapshot())
      .graph.nodes.map((n) => n.name)
      .sort(),
    ['input_subtotal', 'label', 'output_out', 'rate', 'tax', 'total']
  );
  store.runLine('param value 0.5 --node rate');
  assert.equal(values(store).result, '$87.75');

  store.runLine('surface');
  const top = flowOf(store.getSnapshot());
  assert.equal(top.scope, '');
  assert.equal(top.selected, 'pricing');
  // Undo takes back the rate, not the looking around.
  store.runLine('undo');
  assert.equal(values(store).result, '$70.20');
});

test('promoted parameters are the parameters of the subnet', () => {
  const store = flow([...PROMOTED, 'select-node pricing']);
  const selected = graphSelection(store.getSnapshot());
  assert.deepEqual(selected?.params, [
    { name: 'rate', value: 0.2, options: undefined },
    { name: 'currency', value: '$', options: undefined },
    { name: 'decimals', value: 2, options: undefined },
  ]);
  // Each keeps what it was inside, and says how its field is shown.
  assert.deepEqual(selected?.definitions, [
    {
      name: 'rate',
      type: 'number',
      default: 0.2,
      schema: { minimum: 0, maximum: 1 },
      label: 'Tax rate',
      group: 'Tax',
    },
    {
      name: 'currency',
      type: 'string',
      default: '$',
      label: 'Currency',
      group: 'Display',
      row: 'money',
    },
    {
      name: 'decimals',
      type: 'integer',
      default: 2,
      schema: { minimum: 0, maximum: 100 },
      label: 'Decimals',
      group: 'Display',
      row: 'money',
    },
  ]);
  // The window: a Tax section, and Display with two fields side by side.
  assert.deepEqual(paramsLayout(selected?.definitions ?? []), {
    sections: [
      { title: 'Tax', rows: [['rate']] },
      { title: 'Display', rows: [['currency', 'decimals']] },
    ],
  });
  // Nothing is stored on the subnet until a value differs from its default.
  assert.equal(
    nodeAt(store.getSnapshot().graph, '/graph/pricing')?.props,
    undefined
  );
  assert.equal(values(store).result, '$70.20');
});

test('setting a parameter of the subnet changes the nodes inside it', () => {
  const store = flow([...PROMOTED, 'select-node pricing', 'param rate 0.1']);
  assert.deepEqual(nodeAt(store.getSnapshot().graph, '/graph/pricing')?.props, [
    { name: 'rate', type: 'number', value: 0.1 },
  ]);
  // 58.5 + 58.5 x 0.1
  assert.equal(values(store).result, '$64.35');
  store.runLine('param currency "EUR "');
  store.runLine('param decimals 0');
  assert.equal(values(store).result, 'EUR 64');
  // The inner node is fed by the parameter, not holding a value of its own.
  assert.deepEqual(
    nodeAt(store.getSnapshot().graph, '/graph/pricing/rate')?.props,
    [{ name: 'value', value: { ref: './prop_rate' } }]
  );
  // Going back to the default stores nothing again.
  store.runLine('param rate 0.2');
  store.runLine('param currency "$"');
  store.runLine('param decimals 2');
  assert.equal(
    nodeAt(store.getSnapshot().graph, '/graph/pricing')?.props?.length,
    0
  );
});

test('a promoted parameter keeps the range and type it was given', () => {
  const store = flow([...PROMOTED, 'select-node pricing']);
  assert.match(refused(store, 'param rate 2') ?? '', /from 0 to 1/);
  assert.match(refused(store, 'param decimals 1.5') ?? '', /whole number/);
  assert.match(refused(store, 'param rate high') ?? '', /a number/);
  assert.match(
    refused(store, 'param colour red') ?? '',
    /no parameter "colour"/
  );
});

test('two subnets with the same inside can be set differently', () => {
  // The same promoted rate, in a second subnet built the same way.
  const store = flow([
    ...PROMOTED,
    'add-node const:number --name net',
    'param value 100',
    'add-node shop:calc --name vat',
    'param op multiply',
    'connect net vat.a',
    'add-node const:number --name share',
    'param value 0.2',
    'connect share vat.b',
    'subnet duty --nodes vat,share',
    'dive duty',
    'promote share.value --as rate',
    'surface',
    'param rate 0.05 --node duty',
    'param rate 0.5 --node pricing',
  ]);
  const after = values(store);
  assert.equal(after.duty, 5);
  // 58.5 + 58.5 x 0.5
  assert.equal(after.pricing, '$87.75');
});

test('a parameter can be promoted again through a subnet in a subnet', () => {
  const store = flow([
    'add-node const:number --name price',
    'param value 19.5',
    'add-node const:number --name quantity',
    'param value 3',
    'add-node shop:calc --name subtotal',
    'param op multiply',
    'connect price subtotal.a',
    'connect quantity subtotal.b',
    'subnet outer --nodes subtotal',
    'dive outer',
    'subnet inner --nodes subtotal',
    'dive inner',
    'promote subtotal.op',
    'surface',
    'promote inner.op --as mode --label Mode',
    'surface',
  ]);
  assert.equal(flowOf(store.getSnapshot()).scope, '');
  assert.equal(values(store).outer, 58.5);
  // The options of the innermost parameter came up with it.
  assert.deepEqual(graphSelection(store.getSnapshot())?.params, [
    {
      name: 'mode',
      value: 'multiply',
      options: ['add', 'subtract', 'multiply'],
    },
  ]);
  store.runLine('param mode add --node outer');
  const after = values(store);
  assert.equal(after.outer, 22.5);
  assert.equal(after['outer/inner/subtotal'], 22.5);
  assert.match(
    refused(store, 'param mode power --node outer') ?? '',
    /one of add/
  );
});

test('demoting gives the node its parameter back with the value in use', () => {
  const store = flow([
    ...PROMOTED,
    'param rate 0.1 --node pricing',
    'dive pricing',
    'demote rate.value',
  ]);
  const { graph } = store.getSnapshot();
  assert.deepEqual(nodeAt(graph, '/graph/pricing/rate')?.props, [
    { name: 'value', value: 0.1 },
  ]);
  assert.equal(nodeAt(graph, '/graph/pricing/prop_rate'), undefined);
  store.runLine('surface');
  assert.deepEqual(
    graphSelection(store.getSnapshot())?.params.map((p) => p.name),
    ['currency', 'decimals']
  );
  assert.equal(values(store).result, '$64.35');
});

test('what does not make sense is refused, and says why', () => {
  const store = flow(PROMOTED);
  assert.match(refused(store, 'promote price.value') ?? '', /inside a subnet/);
  assert.match(
    refused(store, `add-node ${GRAPH_PROP}`) ?? '',
    /inside a subnet/
  );
  assert.match(refused(store, 'dive price') ?? '', /not a subnet/);
  assert.match(refused(store, 'surface') ?? '', /top of the flow/);
  // Two nodes that both feed the outside cannot be one subnet.
  assert.match(
    refused(store, 'subnet both --nodes price,quantity') ?? '',
    /gives one value/
  );
  // price reaches result through pricing, so pricing would be fed by the
  // subnet and feed it too.
  assert.match(
    refused(store, 'subnet around --nodes price,result') ?? '',
    /pricing sits between/
  );
  store.runLine('dive pricing');
  assert.match(
    refused(store, 'promote rate.value') ?? '',
    /already takes its value/
  );
  assert.match(
    refused(store, 'promote label.suffix --as rate') ?? '',
    /already has a parameter "rate"/
  );
  // A promoted parameter would be cut off from the node that reads it.
  assert.match(
    refused(store, 'subnet deeper --nodes rate') ?? '',
    /rate.value refers to prop_rate/
  );
  assert.match(
    refused(store, 'subnet edge --nodes prop_rate') ?? '',
    /stays there/
  );
});

test('a subnet saves, loads and undoes as one piece of the workspace', () => {
  const persistence = memoryPersistence();
  const store = flow(
    [...PROMOTED, 'param rate 0.1 --node pricing', 'dive pricing', 'save'],
    persistence
  );
  const hash = store.hash('/graph/pricing');

  const loaded = flow(['load'], persistence);
  // It opens where it was left: inside the subnet.
  assert.equal(flowOf(loaded.getSnapshot()).scope, 'pricing');
  assert.equal(loaded.hash('/graph/pricing'), hash);
  assert.equal(values(loaded).result, '$64.35');

  // A parameter set on the subnet changes its hash, and no other node's.
  const price = loaded.hash('/graph/price');
  loaded.runLine('surface');
  loaded.runLine('param decimals 1 --node pricing');
  assert.notEqual(loaded.hash('/graph/pricing'), hash);
  assert.equal(loaded.hash('/graph/price'), price);
  // What changed is the subnet and the folders above it; `surface` changed
  // what is shown.
  assert.deepEqual(loaded.changes(), [
    '/graph',
    '/graph/pricing',
    '/workspace',
    '/workspace/graph',
  ]);

  // Undoing the subnet itself puts the four nodes back where they were.
  const flat = flow([...SUBNET, 'undo']);
  assert.equal(nodeAt(flat.getSnapshot().graph, '/graph/pricing'), undefined);
  assert.equal(values(flat).result, '$70.20');
});

test('the subnet layout builds the showcase with one command', () => {
  const store = flow(['layout subnet']);
  const doc = flowOf(store.getSnapshot());
  assert.equal(doc.selected, 'pricing');
  assert.equal(doc.values?.result, '$70.20');
  assert.deepEqual(
    graphSelection(store.getSnapshot())?.params.map((p) => p.name),
    ['rate', 'currency', 'decimals']
  );
});

test('a neighbour referred to inside a subnet stays referred to when the subnet is wrapped', () => {
  const store = flow([
    ...SUBNET,
    'dive pricing',
    'add-node const:number --name sign',
    'param value 3',
    'refer label.decimals sign',
    'surface',
  ]);
  assert.deepEqual(
    nodeAt(store.getSnapshot().graph, '/graph/pricing/label')?.props?.find(
      (p) => p.name === 'decimals'
    )?.value,
    { ref: './sign' }
  );
  assert.equal(values(store).result, '$70.200');
  store.runLine('subnet shop --nodes pricing');
  assert.equal(values(store).result, '$70.200');
});

test('a subnet does not make a second node of a name it holds', () => {
  const store = flow([
    'add-node const:number --name price',
    'add-node math:add --name input_price',
    'connect price input_price.a',
  ]);
  assert.match(
    refused(store, 'subnet s --nodes input_price') ?? '',
    /would need a node "input_price"/
  );
});

test('a promoted range can be narrower than the one inside, not wider', () => {
  const store = flow([...SUBNET, 'dive pricing']);
  assert.match(
    refused(store, 'promote label.decimals --max 200') ?? '',
    /narrower, not wider/
  );
  store.runLine('promote label.decimals --max 4');
  store.runLine('surface');
  assert.match(
    refused(store, 'param decimals 5 --node pricing') ?? '',
    /0 to 4/
  );
});

test('demoting leaves nothing behind on the subnet, and nothing cut off', () => {
  const store = flow([
    ...PROMOTED,
    'param rate 0.1 --node pricing',
    'dive pricing',
    'demote rate.value',
  ]);
  // What the subnet was set to went with the parameter.
  assert.equal(
    nodeAt(store.getSnapshot().graph, '/graph/pricing')?.props?.length ?? 0,
    0
  );
  store.runLine('param value 0.3 --node rate');
  store.runLine('promote rate.value --as rate');
  store.runLine('surface');
  // It reads what the node holds now, not what the subnet was set to.
  assert.deepEqual(graphSelection(store.getSnapshot())?.params.at(-1), {
    name: 'rate',
    value: 0.3,
    options: undefined,
  });

  // A parameter node that a wire starts at is not taken away.
  store.runLine('dive pricing');
  store.runLine('add-node math:add --name extra');
  store.runLine('connect prop_rate extra.a');
  assert.match(refused(store, 'demote rate.value') ?? '', /A wire starts at/);
  assert.equal(
    nodeAt(store.getSnapshot().graph, '/graph/pricing/prop_rate')?.type,
    GRAPH_PROP
  );
});

test('a parameter promoted twice is demoted from the top down', () => {
  const store = flow([
    'add-node const:number --name price',
    'add-node shop:calc --name subtotal',
    'connect price subtotal.a',
    'subnet outer --nodes subtotal',
    'dive outer',
    'subnet inner --nodes subtotal',
    'dive inner',
    'promote subtotal.op',
    'surface',
    'promote inner.op',
    'dive inner',
  ]);
  assert.match(
    refused(store, 'demote subtotal.op') ?? '',
    /takes its value from/
  );
});

test('a port that is wired outside keeps its name', () => {
  const store = flow([...SUBNET, 'dive pricing']);
  assert.match(
    refused(store, 'param portName net --node input_subtotal') ?? '',
    /disconnect it there/
  );
});

test('a node of another type keeps the value it computed with when demoted', () => {
  // Text "3" promoted from the label, and read by a number node as 3.
  const store = flow([
    ...SUBNET,
    'dive pricing',
    'param suffix 3 --node label',
    'promote label.suffix --as places',
    'refer rate.value prop_places',
    'demote label.suffix',
  ]);
  const { graph } = store.getSnapshot();
  assert.deepEqual(nodeAt(graph, '/graph/pricing/rate')?.props, [
    { name: 'value', type: 'number', value: 3 },
  ]);
  assert.equal(nodeAt(graph, '/graph/pricing/prop_places'), undefined);
});

test('JSON shaped like a reference is data: it runs, promotes and demotes as given', () => {
  const remove = registerNodeType({
    context: 'js',
    category: 'shop',
    name: 'keep',
    description: 'The JSON it is set to.',
    inputs: [],
    outputs: [{ name: 'value', type: 'json' }],
    props: [{ name: 'data', type: 'json' }],
    impl: (_, props) => ({ value: props.data }),
  });
  try {
    const data = { ref: '/graph/price' };
    const store = flow([
      ...SUBNET,
      'dive pricing',
      'add-node shop:keep --name kept',
    ]);
    // As the parameter window sets it: the terminal gives text.
    store.dispatch({
      name: 'graph.set',
      args: { key: 'data', value: data, node: 'kept' },
    });
    const kept = () =>
      nodeAt(store.getSnapshot().graph, '/graph/pricing/kept')?.props;
    const saved = [{ name: 'data', type: 'json', value: { literal: data } }];
    assert.deepEqual(kept(), saved);
    // No wire is drawn from it, and it is not shown as fed by another node.
    assert.deepEqual(
      graphSelection(store.getSnapshot())?.params.find((p) => p.name === 'data')
        ?.value,
      data
    );
    assert.deepEqual(values(store)['pricing/kept'], data);
    store.runLine('promote kept.data --as data');
    store.runLine('surface');
    assert.deepEqual(values(store)['pricing/kept'], data);
    store.runLine('dive pricing');
    store.runLine('demote kept.data');
    assert.deepEqual(kept()?.[0].value, { literal: data });
    assert.deepEqual(values(store)['pricing/kept'], data);
  } finally {
    remove();
  }
});

test('options cleared on a parameter node are no options', () => {
  const store = flow([
    ...SUBNET,
    'dive pricing',
    'promote tax.op --as op',
    'param options [] --node prop_op',
    'surface',
    'select-node pricing',
    // Any text is taken once there is no list to pick from.
    'param op anything',
  ]);
  assert.equal(
    graphSelection(store.getSnapshot())?.params.find((p) => p.name === 'op')
      ?.options,
    undefined
  );
});

// A subnet made into a type. The pricing subnet becomes the type "pricing",
// kept once in the definitions of the graph; what was the subnet is a node of that
// type, and so is every other one added.
const DEFINED = [...PROMOTED, 'define pricing'];

test('opening a saved subnet inherits the custom definitions and parameters of its context', () => {
  const store = flow([
    ...DEFINED,
    'subnet box --nodes pricing',
    'graph.open --source /graph/box',
    'graph.select pricing',
  ]);
  assert.equal(
    nodeAt(store.getSnapshot().graph, '/graph/box')?.context,
    undefined
  );
  const doc = flowOf(store.getSnapshot());
  assert.equal(doc.root.context, 'js');
  const pricing = doc.types.find((d) => typeId(d) === 'asset:pricing');
  assert.ok(pricing);
  assert.deepEqual(
    pricing.inputs.map((p) => p.name),
    ['subtotal']
  );
  assert.deepEqual(
    pricing.outputs.map((p) => p.name),
    ['out']
  );
  assert.deepEqual(
    graphSelection(store.getSnapshot())?.params.map((p) => p.name),
    ['rate', 'currency', 'decimals']
  );
});

test('a subnet made into a type is kept once, and its node holds only its values', () => {
  const store = flow([
    ...PROMOTED,
    'param rate 0.1 --node pricing',
    'define pricing',
  ]);
  const { graph } = store.getSnapshot();
  // The node in the flow: a type, the values set on it, and nothing inside.
  const instance = nodeAt(graph, '/graph/pricing');
  assert.equal(instance?.type, 'asset:pricing');
  assert.deepEqual(instance?.props, [
    { name: 'rate', type: 'number', value: 0.1 },
  ]);
  assert.equal(instance?.nodes, undefined);
  // What it runs is in the one place every node of the type reads.
  assert.deepEqual(
    graph.definitions
      ?.find((d) => d.context === 'js' && typeId(d) === 'asset:pricing')
      ?.graph?.nodes.map((n) => n.name)
      .sort(),
    [
      'input_subtotal',
      'label',
      'output_out',
      'prop_currency',
      'prop_decimals',
      'prop_rate',
      'rate',
      'tax',
      'total',
    ].sort()
  );
  // It computes what the subnet did, and still has its parameters.
  assert.equal(values(store).result, '$64.35');
  assert.deepEqual(
    graphSelection(store.getSnapshot())?.params.map((p) => p.name),
    ['rate', 'currency', 'decimals']
  );
});

test('more nodes of the type run the same definition with their own values', () => {
  const store = flow([
    ...DEFINED,
    'add-node asset:pricing --name local',
    'connect subtotal local.subtotal',
    'param rate 0.05',
    'param currency "EUR "',
    'param decimals 0',
  ]);
  const all = values(store);
  assert.equal(all.pricing, '$70.20');
  assert.equal(all.local, 'EUR 61');
  // The nodes inside each are computed apart.
  assert.equal(Number(all['pricing/tax']).toFixed(3), '11.700');
  assert.equal(Number(all['local/tax']).toFixed(3), '2.925');
  // The second one stores its three values and no copy of the nodes.
  const local = nodeAt(store.getSnapshot().graph, '/graph/local');
  assert.equal(local?.type, 'asset:pricing');
  assert.equal(local?.props?.length, 3);
  assert.equal(local?.nodes, undefined);
});

test('a node of a type cannot be entered: there is nothing inside it', () => {
  const store = flow(DEFINED);
  assert.match(refused(store, 'dive pricing') ?? '', /nothing inside it/);
  assert.equal(flowOf(store.getSnapshot()).scope, '');
});

test('a node of a type made a subnet again has its own copy to change', () => {
  const store = flow([
    ...DEFINED,
    'add-node asset:pricing --name local',
    'connect subtotal local.subtotal',
    'inline local',
    'dive local',
    'param op subtract --node total',
    'surface',
  ]);
  const all = values(store);
  // Only the copy changed: the type and its other node did not.
  assert.equal(all.local, '$46.80');
  assert.equal(all.pricing, '$70.20');
});

test('a type reads nothing outside itself, and has one name', () => {
  const store = flow([
    ...SUBNET,
    'dive pricing',
    'refer label.prefix /workspace.focus',
    'surface',
  ]);
  assert.match(
    refused(store, 'define pricing') ?? '',
    /refers to "\/workspace", outside the subnet/
  );
  const made = flow(DEFINED);
  made.runLine('subnet pricing2 --nodes price');
  assert.match(
    refused(made, 'define pricing2 --as pricing') ?? '',
    /already a type "asset:pricing"/
  );
  // "/" separates node paths, so no type is named with one.
  assert.match(
    refused(made, 'define pricing2 --as shop/pricing') ?? '',
    /letters, digits, - or _/
  );
  for (const part of ['context', 'category', 'name'])
    assert.throws(
      () =>
        registerNodeType({
          context: 'js',
          category: 'shop',
          name: 'half',
          outputs: [{ name: 'value', type: 'number' }],
          impl: () => ({ value: 0 }),
          [part]: 'a/b',
        }),
      /letters, digits, - or _/
    );
  assert.match(refused(made, 'add-node nothing') ?? '', /no node type/);
  // A name every object has is not a node type.
  assert.match(refused(made, 'add-node constructor') ?? '', /no node type/);
});

test('a type keeps what its nodes read from each other', () => {
  // A parameter that takes the value of a parameter beside it, as a saved
  // workspace can hold: no command writes one.
  const persistence = memoryPersistence();
  const store = flow(
    [
      ...SUBNET,
      'dive pricing',
      'add-node const:number --name precision',
      'param value 1',
      'surface',
      'save reads',
    ],
    persistence
  );
  const saved = JSON.parse(persistence.load('reads') ?? '');
  const find = (nodes: Node[], name: string): Node | undefined =>
    nodes
      .flatMap((n) => [n, find(n.nodes ?? [], name)])
      .find((n) => n?.name === name);
  const label = find(saved.nodes, 'label');
  assert.ok(label);
  label.props = [
    ...(label.props ?? []),
    {
      name: 'decimals',
      type: 'integer',
      value: { ref: '/graph/pricing/precision.value' },
    },
  ];
  persistence.save('reads', JSON.stringify(saved));
  store.runLine('load reads');
  assert.equal(values(store).result, '$70.2');
  for (const line of [
    'define pricing',
    'add-node asset:pricing --name local',
    'connect subtotal local.subtotal',
  ])
    assert.equal(store.runLine(line).ok, true, line);
  const all = values(store);
  assert.equal(all.result, '$70.2');
  assert.equal(all.local, '$70.2');
});

test('a value that holds more than a reference is not one', () => {
  assert.equal(refOf({ ref: '/workspace.focus', note: 'kept' }), null);
  assert.equal(refOf({ ref: '/workspace.focus' }), '/workspace.focus');
});

test('a type is saved, loaded, undone and hashed with the workspace', () => {
  const persistence = memoryPersistence();
  const store = flow([...PROMOTED, 'save types'], persistence);
  const before = store.hash('/graph');
  store.runLine('define pricing');
  assert.notEqual(store.hash('/graph'), before);
  // The type is in the graph's own table, which is hashed with it.
  assert.equal(store.getSnapshot().graph.definitions?.length, 1);
  // Making a type is one step to undo.
  store.runLine('undo');
  assert.equal(
    nodeAt(store.getSnapshot().graph, '/graph/pricing')?.type,
    SUBNET_TYPE
  );
  assert.equal(store.getSnapshot().graph.definitions, undefined);
  assert.equal(store.hash('/graph'), before);
  store.runLine('redo');
  store.runLine('save types');
  const again = flow(['load types'], persistence);
  assert.equal(
    nodeAt(again.getSnapshot().graph, '/graph/pricing')?.type,
    'asset:pricing'
  );
  assert.equal(values(again).result, '$70.20');
});

test('the palette finds every type there is to add, and FBP runs the flow', async () => {
  // A type a plugin brings, beside the ones here and the one made of a subnet.
  const remove = registerNodeType({
    context: 'js',
    category: 'shop',
    name: 'double',
    description: 'Twice a number.',
    inputs: [{ name: 'in', type: 'number', optional: true }],
    outputs: [{ name: 'value', type: 'number' }],
    impl: (inputs) => ({ value: Number(inputs.in ?? 0) * 2 }),
  });
  try {
    const store = flow(DEFINED);
    const found = (query: string) => {
      const state = store.getSnapshot();
      const rows = paletteItems(store.registry, keysOf(state.graph), state);
      return searchPalette(rows, query)[0];
    };
    assert.equal(found('math:add').line, 'add-node math:add');
    // A row is something that can be done here: nothing is promoted at the top.
    assert.equal(found('promote').line, 'promote');

    assert.equal(found('double').summary, 'Twice a number.');
    assert.equal(found('pricing').line, 'add-node asset:pricing');
    assert.equal(found('pricing').needsArgs, false);
    // What a row says is the line that is run.
    for (const line of [
      found('pricing').line,
      'connect subtotal pricing1.subtotal',
      'param rate 0.1 --node pricing1',
      found('double').line,
      'connect subtotal double1.in',
    ])
      assert.equal(store.runLine(line).ok, true, line);
    const all = values(store);
    assert.equal(all.pricing1, '$64.35');
    assert.equal(all.double1, 117);

    const { root } = flowOf(store.getSnapshot());
    const definitions = nodeDefinitions();
    assert.deepEqual(
      root.definitions
        ?.find((d) => d.name === 'pricing')
        ?.props?.map((p) => p.name),
      ['rate', 'currency', 'decimals']
    );
    assert.deepEqual(validateGraph(root, { definitions }), []);
    // The evaluator of FBP runs the same flow from the same definitions, each
    // registered type computing as it does here, and gets what Workspace got.
    const [runnable, graph] = [definitions, root];
    for (const [outputNode, outputPort] of [
      ['pricing', 'out'],
      ['pricing1', 'out'],
      ['double1', 'value'],
    ])
      assert.equal(
        await evaluate(graph, {
          definitions: runnable,
          outputNode,
          outputPort,
        }),
        all[outputNode],
        outputNode
      );
    remove();
    assert.match(refused(store, 'add-node shop:double') ?? '', /no node type/);
  } finally {
    remove();
  }
});

test('a wire is named by the port FBP gives the value on', async () => {
  // The output of the subnet is renamed, and a node inside reads the node on
  // its boundary: FBP names those ports `net` and `value`.
  const store = flow([
    ...SUBNET,
    'disconnect result.in',
    'dive pricing',
    'param portName net --node output_out',
    'add-node workspace:format --name copy',
    'connect output_out copy.in',
    'surface',
    'connect pricing result.in',
    'define pricing',
    // Wrapped again with nothing reading it: the wire inside is from `net`.
    'disconnect result.in',
    'subnet shop --nodes pricing',
    'connect shop result.in',
  ]);
  const all = values(store);
  assert.equal(all.result, '$70.20');
  const { root, types } = flowOf(store.getSnapshot());
  assert.deepEqual(
    root.edges?.find((edge) => edge.dst.node === 'result')?.src,
    { node: 'shop', port: 'out' }
  );
  assert.deepEqual(
    root.nodes
      .find((node) => node.name === 'shop')
      ?.edges?.find((edge) => edge.dst.node === 'output_out')?.src,
    { node: 'pricing', port: 'net' }
  );
  assert.deepEqual(
    types[0].graph?.edges.find((edge) => edge.dst.node === 'copy')?.src,
    { node: 'output_out', port: 'value' }
  );
  const definitions = nodeDefinitions();
  assert.deepEqual(validateGraph(root, { definitions }), []);
  assert.equal(
    await evaluate(root, {
      definitions,
      outputNode: 'result',
      outputPort: 'value',
    }),
    all.result
  );
});

test('a flow of the Flows editor gives one answer in FBP and in Workspace', async () => {
  // The price of the kitchen sink: its operands are typed on the nodes, not
  // wired. 4 orders: (4 x 120 - 15) x 1.08.
  const price = kitchenSink.nodes.find((node) => node.name === 'price')!;
  const graph = {
    name: 'priced',
    context: 'js',
    nodes: [
      {
        name: 'orders',
        type: 'const:number',
        props: [{ name: 'value', value: 4 }],
      },
      price,
    ],
    edges: [
      {
        src: { node: 'orders', port: 'value' },
        dst: { node: 'price', port: 'count' },
      },
    ],
  };
  const definitions = nodeDefinitions();
  assert.deepEqual(validateGraph(graph, { definitions }), []);
  const here = valuesOf(graph).price as number;
  assert.equal(here.toFixed(2), '502.20');
  assert.equal(
    await evaluate(graph, {
      definitions,
      outputNode: 'price',
      outputPort: 'total',
    }),
    here
  );
});

test('an input with no wire and no prop takes the default of its type', async () => {
  const remove = registerNodeType({
    context: 'js',
    category: 'shop',
    name: 'taxed',
    description: 'A number with tax.',
    inputs: [
      { name: 'in', type: 'number' },
      { name: 'rate', type: 'number' },
    ],
    outputs: [{ name: 'value', type: 'number' }],
    props: [{ name: 'rate', type: 'number', default: 2 }],
    impl: (inputs) => ({ value: Number(inputs.in) * Number(inputs.rate) }),
  });
  try {
    const graph = {
      name: 'taxes',
      context: 'js',
      nodes: [
        {
          name: 'price',
          type: 'const:number',
          props: [{ name: 'value', value: 5 }],
        },
        { name: 'total', type: 'shop:taxed' },
      ],
      edges: [
        {
          src: { node: 'price', port: 'value' },
          dst: { node: 'total', port: 'in' },
        },
      ],
    };
    const definitions = nodeDefinitions();
    assert.deepEqual(validateGraph(graph, { definitions }), []);
    assert.equal(valuesOf(graph).total, 10);
    assert.equal(
      await evaluate(graph, {
        definitions,
        outputNode: 'total',
        outputPort: 'value',
      }),
      10
    );
  } finally {
    remove();
  }
});

test('a value kept as a literal is given as the JSON it holds', async () => {
  // A default that reads as a reference is not one: FBP keeps it wrapped.
  const remove = registerNodeType({
    context: 'js',
    category: 'shop',
    name: 'pick',
    description: 'What it is given.',
    inputs: [{ name: 'in', type: 'json' }],
    outputs: [{ name: 'value', type: 'json' }],
    props: [{ name: 'in', type: 'json', default: { ref: 'nowhere' } }],
    impl: (inputs) => ({ value: inputs.in }),
  });
  try {
    const graph = (props?: Node['props']): Graph => ({
      name: 'picks',
      context: 'js',
      nodes: [{ name: 'picked', type: 'shop:pick', props }],
      edges: [],
    });
    const definitions = nodeDefinitions();
    for (const [props, expected] of [
      [undefined, { ref: 'nowhere' }],
      [[{ name: 'in', value: { literal: { literal: 1 } } }], { literal: 1 }],
    ] as [Node['props'], Json][]) {
      assert.deepEqual(valuesOf(graph(props)).picked, expected);
      assert.deepEqual(
        await evaluate(graph(props), {
          definitions,
          outputNode: 'picked',
          outputPort: 'value',
        }),
        expected
      );
    }
  } finally {
    remove();
  }
});
