import type { Json } from '@constructive-desktop/plugin-workspace/kit';
import type { Edge, Graph, Node } from '@fbp/types';

// The node types of the sample flow: what goes in, what can be set, and what
// comes out.
export type NodeType = {
  summary: string;
  inputs: string[];
  params: Record<string, { value: Json; options?: string[] }>;
  run(inputs: Record<string, Json>, params: Record<string, Json>): Json;
};

const number = (value: Json) => Number(value ?? 0);

export const NODE_TYPES: Record<string, NodeType> = {
  number: {
    summary: 'A number.',
    inputs: [],
    params: { value: { value: 0 } },
    run: (_, params) => number(params.value),
  },
  math: {
    summary: 'Adds, subtracts, multiplies or divides two numbers.',
    inputs: ['a', 'b'],
    params: {
      op: { value: 'add', options: ['add', 'subtract', 'multiply', 'divide'] },
    },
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
    params: {
      prefix: { value: '' },
      suffix: { value: '' },
      decimals: { value: 2 },
    },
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
    params: {},
    run: (inputs) => inputs.in ?? null,
  },
};

export const paramsOf = (node: Node): Record<string, Json> =>
  Object.fromEntries((node.props ?? []).map((p) => [p.name, p.value as Json]));

export const sourceOf = (graph: Graph, node: string, port: string) =>
  graph.edges.find(
    (edge: Edge) => edge.dst.node === node && edge.dst.port === port
  )?.src.node ?? null;

// The value of every node, each computed once from the nodes wired into it.
export function evaluate(graph: Graph): Record<string, Json> {
  const values: Record<string, Json> = {};
  const visit = (name: string, path: string[]): Json => {
    if (name in values) return values[name];
    if (path.includes(name))
      throw new Error(`${[...path, name].join(' -> ')} is a loop.`);
    const node = graph.nodes.find((n) => n.name === name);
    const type = NODE_TYPES[node.type];
    const inputs: Record<string, Json> = {};
    for (const port of type.inputs) {
      const from = sourceOf(graph, name, port);
      if (from) inputs[port] = visit(from, [...path, name]);
    }
    return (values[name] = type.run(inputs, paramsOf(node)));
  };
  for (const node of graph.nodes) visit(node.name, []);
  return values;
}
