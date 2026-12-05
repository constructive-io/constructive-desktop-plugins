import {
  type Json,
  leaf,
  linksOf,
  type PropDefinition,
  propsOf,
} from '@constructive-desktop/plugin-workspace/kit';
import type { Edge, Graph, Node, NodeDefinition } from '@fbp/types';

export const ID = 'graph';

// The node types of the sample flow: what goes in, what can be set, and what
// comes out.
export type NodeType = {
  summary: string;
  inputs: string[];
  // What can be set on a node, as FBP property definitions.
  props: PropDefinition[];
  run(inputs: Record<string, Json>, params: Record<string, Json>): Json;
};

const number = (value: Json) => Number(value ?? 0);

export const NODE_TYPES: Record<string, NodeType> = {
  number: {
    summary: 'A number.',
    inputs: [],
    props: [{ name: 'value', type: 'number', default: 0 }],
    run: (_, params) => number(params.value),
  },
  math: {
    summary: 'Adds, subtracts, multiplies or divides two numbers.',
    inputs: ['a', 'b'],
    props: [
      {
        name: 'op',
        type: 'string',
        default: 'add',
        options: ['add', 'subtract', 'multiply', 'divide'],
      },
    ],
    run: ({ a, b }, { op }) =>
      op === 'subtract'
        ? number(a) - number(b)
        : op === 'multiply'
          ? number(a) * number(b)
          : op === 'divide'
            ? number(a) / number(b)
            : number(a) + number(b),
  },
  format: {
    summary: 'Puts text before and after a value.',
    inputs: ['in'],
    props: [
      { name: 'prefix', type: 'string', default: '' },
      { name: 'suffix', type: 'string', default: '' },
      {
        name: 'decimals',
        type: 'integer',
        default: 2,
        schema: { minimum: 0, maximum: 100 },
      },
    ],
    run: (inputs, { prefix, suffix, decimals }) =>
      `${prefix}${
        typeof inputs.in === 'number'
          ? inputs.in.toFixed(number(decimals))
          : (inputs.in ?? '')
      }${suffix}`,
  },
  output: {
    summary: 'The result of the flow.',
    inputs: ['in'],
    props: [],
    run: (inputs) => inputs.in ?? null,
  },
};

// The same types as FBP node definitions, so `validateGraph` and any other
// FBP tool can check a saved flow against them.
export const DEFINITIONS: NodeDefinition[] = Object.entries(NODE_TYPES).map(
  ([name, type]) => ({
    context: '',
    category: 'core',
    name,
    description: type.summary,
    inputs: type.inputs.map((input) => ({
      name: input,
      type: 'json',
      optional: true,
    })),
    outputs: [{ name: 'out', type: 'json' }],
    props: type.props,
  })
);

export const sourceOf = (graph: Graph, node: string, port: string) =>
  graph.edges.find(
    (edge: Edge) => edge.dst.node === node && edge.dst.port === port
  )?.src.node ?? null;

// The wires the flow does not store: a parameter that refers to another node
// (/graph/price) is fed by it, as if wired.
export const refsIn = (graph: Graph) => linksOf(graph.nodes, `/${ID}`);
// The value of every node, each computed once from the nodes wired into it.
// Throws when the flow has a loop or a node gives no usable number.
export function evaluate(graph: Graph): Record<string, Json> {
  const values = new Map<string, Json>();
  const refs = refsIn(graph);
  const visit = (name: string, path: string[]): Json => {
    if (values.has(name)) return values.get(name);
    if (path.includes(name))
      throw new Error(`${[...path, name].join(' -> ')} is a loop.`);
    const node = graph.nodes.find((n) => n.name === name);
    if (!node) throw new Error(`The flow has no node "${name}".`);
    const type = NODE_TYPES[node.type];
    const inputs: Record<string, Json> = {};
    for (const port of type.inputs) {
      const from = sourceOf(graph, name, port);
      if (from) inputs[port] = visit(from, [...path, name]);
    }
    const params = propsOf(node, type.props, (ref) => {
      if (!refs.some((r) => r.dst.node === name && r.src.node === leaf(ref)))
        throw new Error(`${name} refers to ${ref}, which is not in the flow.`);
      return visit(leaf(ref), [...path, name]);
    });
    const value = type.run(inputs, params);
    if (typeof value === 'number' && !Number.isFinite(value))
      throw new Error(`${name} has no finite result.`);
    values.set(name, value);
    return value;
  };
  for (const node of graph.nodes) visit(node.name, []);
  return Object.fromEntries(values);
}
