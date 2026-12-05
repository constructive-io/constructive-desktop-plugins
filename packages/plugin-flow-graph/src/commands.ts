import {
  type CommandSpec,
  docOf,
  type Json,
  type Layout,
  type Selected,
  setDoc,
  WorkspaceError,
  type WorkspaceState,
} from '@constructive-desktop/plugin-workspace/kit';
import type { Graph, Node } from '@fbp/types';

import { evaluate, NODE_TYPES, paramsOf, sourceOf } from './nodes.ts';

export const ID = 'graph';
export const CANVAS = 'graph.canvas';

// The flow the canvas shows. It is an FBP graph kept in the workspace, so
// only commands change it and it undoes, saves and loads with the panes.
export type FlowDoc = {
  graph: Graph;
  selected: string | null;
  // The value of each node after the last run, until the flow changes.
  values: Record<string, Json> | null;
};

const EMPTY: FlowDoc = {
  graph: { name: 'flow', nodes: [], edges: [] },
  selected: null,
  values: null,
};

export const flowOf = (state: WorkspaceState): FlowDoc =>
  (docOf(state, ID) as unknown as FlowDoc) ?? EMPTY;

const fail = (message: string): never => {
  throw new WorkspaceError('invalid_args', message);
};

const save = (state: WorkspaceState, doc: FlowDoc) =>
  setDoc(state, ID, doc as unknown as Json);

// A change to the flow makes the last run stale.
const change = (
  state: WorkspaceState,
  graph: Graph,
  selected?: string | null
) =>
  save(state, {
    graph,
    selected: selected === undefined ? flowOf(state).selected : selected,
    values: null,
  });

function nodeOf(state: WorkspaceState, name?: string): Node {
  const doc = flowOf(state);
  const wanted = name ?? doc.selected;
  if (!wanted) return fail('No node is selected.');
  return (
    doc.graph.nodes.find((node) => node.name === wanted) ??
    fail(`The flow has no node "${wanted}".`)
  );
}

const nodes = (_: string, state: WorkspaceState) =>
  flowOf(state).graph.nodes.map((node) => ({
    value: node.name,
    detail: node.type,
  }));

const node = {
  type: 'string',
  description: 'A node. Default: the selected node.',
} as const;

// "total.b" is input b of node total; "total" alone is its first free input.
function inputOf(state: WorkspaceState, text: string) {
  const [name, port, ...rest] = text.split('.');
  if (port === '' || rest.length) fail(`"${text}" is not node.input.`);
  const target = nodeOf(state, name);
  const { inputs } = NODE_TYPES[target.type];
  const { graph } = flowOf(state);
  const free = inputs.find((input) => !sourceOf(graph, name, input));
  if (port ? !inputs.includes(port) : !inputs.length)
    return fail(
      port ? `${name} has no input "${port}".` : `${name} takes no input.`
    );
  return { node: name, port: port ?? free ?? inputs[0] };
}

export const graphCommands: CommandSpec[] = [
  {
    name: 'graph.add',
    aliases: ['add-node'],
    summary:
      'Add a node to the flow, for example "add-node number --name price".',
    positional: ['type'],
    mutates: true,
    args: {
      required: ['type'],
      properties: {
        type: { type: 'string', enum: Object.keys(NODE_TYPES) },
        name: {
          type: 'string',
          description: 'Default: the type and a number.',
        },
        x: { type: 'number' },
        y: { type: 'number' },
      },
    },
    run: (state, args) => {
      const { graph } = flowOf(state);
      const taken = new Set(graph.nodes.map((n) => n.name));
      let name = args.name as string;
      for (let n = 1; !name; n++)
        if (!taken.has(`${args.type}${n}`)) name = `${args.type}${n}`;
      if (taken.has(name)) fail(`The flow already has a node "${name}".`);
      if (!/^[\w-]+$/.test(name))
        fail('A node name is letters, digits, - or _.');
      // A node with no place given goes under the lowest one.
      const below = Math.max(
        -86,
        ...graph.nodes.map((n) => Number(n.meta?.y ?? 0))
      );
      const added: Node = {
        name,
        type: args.type,
        props: Object.entries(NODE_TYPES[args.type].params).map(
          ([key, param]) => ({ name: key, type: 'json', value: param.value })
        ),
        meta: {
          x: args.x ?? 24,
          y: args.y ?? below + 110,
        },
      };
      return change(state, { ...graph, nodes: [...graph.nodes, added] }, name);
    },
  },
  {
    name: 'graph.remove',
    aliases: ['remove-node'],
    summary: 'Remove a node and its wires.',
    positional: ['node'],
    mutates: true,
    args: { properties: { node } },
    complete: nodes,
    run: (state, args) => {
      const { name } = nodeOf(state, args.node);
      const doc = flowOf(state);
      return change(
        state,
        {
          ...doc.graph,
          nodes: doc.graph.nodes.filter((n) => n.name !== name),
          edges: doc.graph.edges.filter(
            (edge) => edge.src.node !== name && edge.dst.node !== name
          ),
        },
        doc.selected === name ? null : doc.selected
      );
    },
  },
  {
    name: 'graph.connect',
    aliases: ['connect'],
    summary: 'Wire a node into an input, for example "connect price total.a".',
    positional: ['from', 'to'],
    mutates: true,
    args: {
      required: ['from', 'to'],
      properties: {
        from: { type: 'string', description: 'The node the value comes from.' },
        to: { type: 'string', description: 'A node, or node.input.' },
      },
    },
    complete: nodes,
    run: (state, args) => {
      const src = { node: nodeOf(state, args.from).name, port: 'out' };
      const dst = inputOf(state, args.to);
      const { graph } = flowOf(state);
      // An input takes one wire: a new one replaces the old.
      const edges = [
        ...graph.edges.filter(
          (edge) => edge.dst.node !== dst.node || edge.dst.port !== dst.port
        ),
        { src, dst },
      ];
      // A wire that leads back into the node it comes from is a loop.
      const seen = new Set<string>();
      const reaches = (name: string): boolean =>
        name === src.node ||
        (!seen.has(name) &&
          Boolean(seen.add(name)) &&
          edges.some((e) => e.src.node === name && reaches(e.dst.node)));
      if (reaches(dst.node)) fail(`${src.node} -> ${dst.node} is a loop.`);
      return change(state, { ...graph, edges });
    },
  },
  {
    name: 'graph.disconnect',
    aliases: ['disconnect'],
    summary: 'Remove the wire into an input, for example "disconnect total.a".',
    positional: ['to'],
    mutates: true,
    args: {
      required: ['to'],
      properties: { to: { type: 'string', description: 'node.input.' } },
    },
    run: (state, args) => {
      const { graph } = flowOf(state);
      const edges = graph.edges.filter(
        (edge) => `${edge.dst.node}.${edge.dst.port}` !== args.to
      );
      if (edges.length === graph.edges.length)
        fail(`Nothing is wired into ${args.to}.`);
      return change(state, { ...graph, edges });
    },
  },
  {
    name: 'graph.select',
    aliases: ['select-node'],
    summary: 'Select a node, or nothing with "select-node --none".',
    positional: ['node'],
    mutates: true,
    args: { properties: { node, none: { type: 'boolean' } } },
    complete: nodes,
    run: (state, args) => {
      const doc = flowOf(state);
      const selected = args.none ? null : nodeOf(state, args.node).name;
      return selected === doc.selected
        ? state
        : save(state, { ...doc, selected });
    },
  },
  {
    name: 'graph.set',
    aliases: ['param'],
    summary: 'Set a parameter of a node, for example "param value 42".',
    positional: ['key', 'value'],
    mutates: true,
    args: {
      required: ['key', 'value'],
      properties: {
        key: { type: 'string' },
        value: { type: 'json' },
        node,
      },
    },
    run: (state, args) => {
      const target = nodeOf(state, args.node);
      const param = NODE_TYPES[target.type].params[args.key];
      if (!param) fail(`A ${target.type} node has no parameter "${args.key}".`);
      // A typed line gives text; a number parameter reads it as a number.
      const value =
        typeof param.value === 'number' ? Number(args.value) : args.value;
      if (typeof param.value === 'number' && !Number.isFinite(value))
        fail(`${args.key} must be a number.`);
      const [low, high] = param.range ?? [];
      if (
        param.range &&
        !(Number.isInteger(value) && value >= low && value <= high)
      )
        fail(`${args.key} must be a whole number from ${low} to ${high}.`);
      if (param.options && !param.options.includes(value))
        fail(`${args.key} must be one of ${param.options.join(', ')}.`);
      const { graph } = flowOf(state);
      return change(state, {
        ...graph,
        nodes: graph.nodes.map((n) =>
          n !== target
            ? n
            : {
                ...n,
                props: n.props.map((p) =>
                  p.name === args.key ? { ...p, value } : p
                ),
              }
        ),
      });
    },
  },
  {
    name: 'graph.move',
    aliases: ['move-node'],
    summary: 'Put a node at a place on the canvas.',
    positional: ['node', 'x', 'y'],
    mutates: true,
    args: {
      required: ['node', 'x', 'y'],
      properties: { node, x: { type: 'number' }, y: { type: 'number' } },
    },
    complete: nodes,
    run: (state, args) => {
      const target = nodeOf(state, args.node);
      if (!Number.isFinite(args.x) || !Number.isFinite(args.y))
        fail('x and y must be numbers.');
      const doc = flowOf(state);
      // Moving a node does not change what the flow computes.
      return save(state, {
        ...doc,
        graph: {
          ...doc.graph,
          nodes: doc.graph.nodes.map((n) =>
            n === target
              ? { ...n, meta: { ...n.meta, x: args.x, y: args.y } }
              : n
          ),
        },
      });
    },
  },
  {
    name: 'graph.run',
    aliases: ['run'],
    summary: 'Run the flow and print the value of each node.',
    mutates: true,
    args: { properties: {} },
    run: (state) => {
      const doc = flowOf(state);
      if (!doc.graph.nodes.length) fail('The flow has no nodes.');
      let values: Record<string, Json>;
      try {
        values = evaluate(doc.graph);
      } catch (stopped) {
        return fail((stopped as Error).message);
      }
      return {
        state: save(state, { ...doc, values }),
        output: Object.entries(values)
          .map(([name, value]) => `${name} = ${JSON.stringify(value)}`)
          .join('\n'),
      };
    },
  },
  {
    name: 'graph.clear',
    aliases: ['clear-graph'],
    summary: 'Remove every node from the flow.',
    mutates: true,
    args: { properties: {} },
    run: (state) => save(state, EMPTY),
  },
];

// What the other panes show for the selected node.
export function graphSelection(state: WorkspaceState): Selected | null {
  const doc = flowOf(state);
  const selected = doc.graph.nodes.find((n) => n.name === doc.selected);
  if (!selected) return null;
  const type = NODE_TYPES[selected.type];
  const params = paramsOf(selected);
  return {
    title: selected.name,
    type: selected.type,
    params: Object.entries(type.params).map(([name, param]) => ({
      name,
      value: params[name],
      options: param.options,
    })),
    inputs: type.inputs.map((name) => ({
      name,
      from: sourceOf(doc.graph, selected.name, name),
    })),
    output: doc.values?.[selected.name] ?? null,
    source: selected as unknown as Json,
    set: (key, value) => ({
      name: 'graph.set',
      args: { key, value, node: selected.name },
    }),
  };
}

// The layout builds its flow the way a person would: one command per node
// and per wire.
export const graphLayouts: Record<string, Layout> = {
  graph: {
    summary: 'A flow that prices an order, on a canvas with a terminal.',
    script: [
      `insert right ${CANVAS} --name canvas`,
      'clear-graph',
      'add-node number --name price --x 24 --y 24',
      'param value 19.5',
      'add-node number --name quantity --x 24 --y 134',
      'param value 3',
      'add-node math --name subtotal --x 204 --y 64',
      'param op multiply',
      'connect price subtotal.a',
      'connect quantity subtotal.b',
      'add-node format --name label --x 384 --y 64',
      'param prefix "$"',
      'connect subtotal label',
      'add-node output --name result --x 564 --y 64',
      'connect label result',
      'run',
      'select-node subtotal',
      'split column terminal --name commands',
      'set sizes 3,1 --target /split1',
      'focus /canvas',
    ],
  },
};
