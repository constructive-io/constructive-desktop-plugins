import type { Edge, EdgeEndpoint, Graph, Node, Port } from '@fbp/types';

export const NODE_WIDTH = 224;
export const PORT_ROW = 26;
export const PORT_Y = 57;

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function endpoint(value: unknown): value is EdgeEndpoint {
  return object(value) && typeof value.node === 'string' && typeof value.port === 'string';
}

export function readGraph(value: unknown): Graph | null {
  if (
    !object(value) ||
    typeof value.name !== 'string' ||
    !Array.isArray(value.nodes) ||
    !Array.isArray(value.edges)
  ) {
    return null;
  }
  if (
    !value.nodes.every(
      (node) => object(node) && typeof node.name === 'string' && typeof node.type === 'string',
    ) ||
    !value.edges.every((edge) => object(edge) && endpoint(edge.src) && endpoint(edge.dst))
  )
    return null;
  return value as unknown as Graph;
}

export function position(node: Node, index: number) {
  return {
    x: Number.isFinite(node.meta?.x) ? Number(node.meta?.x) : (index % 3) * 288,
    y: Number.isFinite(node.meta?.y) ? Number(node.meta?.y) : Math.floor(index / 3) * 180,
  };
}

export function nextNodePosition(nodes: readonly Node[]) {
  let rightmost: ReturnType<typeof position> | undefined;
  for (const [index, node] of nodes.entries()) {
    const point = position(node, index);
    if (!rightmost || point.x > rightmost.x) rightmost = point;
  }
  return rightmost ? { x: rightmost.x + NODE_WIDTH + 64, y: rightmost.y } : { x: 0, y: 0 };
}

export function moveNode(graph: Graph, name: string, x: number, y: number): Graph {
  return {
    ...graph,
    nodes: graph.nodes.map((node) =>
      node.name === name ? { ...node, meta: { ...node.meta, x, y } } : node,
    ),
  };
}

export function nextName(graph: Graph, type: string) {
  const base = type.split(':').at(-1) ?? type;
  const existing = new Set(graph.nodes.map((node) => node.name));
  let index = 1;
  while (existing.has(`${base}${index}`)) index++;
  return `${base}${index}`;
}

export function samePort(a: EdgeEndpoint, b: EdgeEndpoint) {
  return a.node === b.node && a.port === b.port;
}

export function connect(graph: Graph, src: EdgeEndpoint, dst: EdgeEndpoint): Graph {
  if (src.node === dst.node) throw new Error('Connect two different nodes.');
  if (
    !graph.nodes.some((node) => node.name === src.node) ||
    !graph.nodes.some((node) => node.name === dst.node)
  ) {
    throw new Error('Both nodes must be in this flow.');
  }
  if (graph.edges.some((edge) => samePort(edge.src, src) && samePort(edge.dst, dst))) return graph;
  return { ...graph, edges: [...graph.edges, { src, dst }] };
}

export function edgeKey(edge: Edge) {
  return JSON.stringify([edge.src.node, edge.src.port, edge.dst.node, edge.dst.port]);
}

export function disconnect(graph: Graph, key: string): Graph {
  const removed = graph.edges.find((edge) => edgeKey(edge) === key);
  if (!removed) return graph;
  return {
    ...graph,
    edges: graph.edges.filter((edge) => edge !== removed),
    nodes: graph.nodes.map((node) => {
      const direction =
        node.name === removed.src.node
          ? 'outputs'
          : node.name === removed.dst.node
            ? 'inputs'
            : null;
      if (!direction) return node;
      return { ...node, [direction]: ports(graph, node, direction) };
    }),
  };
}

export function ports(
  graph: Graph,
  node: Node,
  direction: 'inputs' | 'outputs',
  fromCatalog?: Port[],
): Port[] {
  const definition = graph.definitions?.find((def) => `${def.category}:${def.name}` === node.type);
  const declared = [
    ...(fromCatalog ?? []),
    ...(definition?.[direction] ?? []),
    ...(node[direction] ?? []),
  ];
  const all = new Map(declared.map((port) => [port.name, port]));
  for (const edge of graph.edges) {
    const end = direction === 'inputs' ? edge.dst : edge.src;
    if (end.node === node.name && !all.has(end.port)) {
      all.set(end.port, { name: end.port, type: 'json' });
    }
  }
  return [...all.values()];
}
