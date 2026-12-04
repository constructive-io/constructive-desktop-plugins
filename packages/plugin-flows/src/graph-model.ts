import type { Edge, EdgeEndpoint, Graph, Node, Port, PropDefinition } from '@fbp/types';

export const NODE_WIDTH = 224;
export const PORT_ROW = 26;
export const PORT_Y = 57;

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function endpoint(value: unknown): value is EdgeEndpoint {
  return object(value) && typeof value.node === 'string' && typeof value.port === 'string';
}

function optionalList(value: unknown, valid: (entry: unknown) => boolean) {
  return value === undefined || (Array.isArray(value) && value.every(valid));
}

function named(value: unknown): value is Record<string, unknown> {
  return object(value) && typeof value.name === 'string';
}

function edge(value: unknown) {
  return object(value) && endpoint(value.src) && endpoint(value.dst);
}

function group(value: unknown) {
  return named(value) && Array.isArray(value.nodes) && value.nodes.every((node) => typeof node === 'string');
}

function node(value: unknown): boolean {
  return named(value) && typeof value.type === 'string' && validContents(value);
}

function validContents(value: Record<string, unknown>) {
  return (
    optionalList(value.nodes, node) &&
    optionalList(value.edges, edge) &&
    optionalList(value.inputs, named) &&
    optionalList(value.outputs, named) &&
    optionalList(value.props, named) &&
    optionalList(value.groups, group)
  );
}

export function readGraph(value: unknown): Graph | null {
  if (
    !named(value) ||
    !Array.isArray(value.nodes) ||
    !Array.isArray(value.edges) ||
    !validContents(value)
  ) {
    return null;
  }
  return value as unknown as Graph;
}

export function position(node: Node, index: number) {
  return {
    x: Number.isFinite(node.meta?.x) ? Number(node.meta?.x) : (index % 3) * 288,
    y: Number.isFinite(node.meta?.y) ? Number(node.meta?.y) : Math.floor(index / 3) * 180,
  };
}

/** A free place to the right of the named node, or of the rightmost one. */
export function nextNodePosition(nodes: readonly Node[], after?: string) {
  if (!nodes.length) return { x: 0, y: 0 };
  const points = nodes.map(position);
  const named = nodes.findIndex(({ name }) => name === after);
  const from = points[named] ?? points.reduce((a, b) => (b.x > a.x ? b : a));
  const x = from.x + NODE_WIDTH + 64;
  let { y } = from;
  while (points.some((point) => Math.abs(point.x - x) < NODE_WIDTH && Math.abs(point.y - y) < 180)) y += 60;
  return { x, y };
}

export function moveNode(graph: Graph, name: string, x: number, y: number): Graph {
  return {
    ...graph,
    nodes: graph.nodes.map((node) =>
      node.name === name ? { ...node, meta: { ...node.meta, x, y } } : node,
    ),
  };
}

export function boundaryField(node: Node) {
  if (node.type === 'graphProp') return 'propName';
  if (node.type === 'graphInput' || node.type === 'graphOutput') return 'portName';
}

export function authoredName(node: Node): string {
  const field = boundaryField(node);
  const value = field && node.props?.find((prop) => prop.name === field)?.value;
  return typeof value === 'string' && value ? value : node.name;
}

function boundaryList(type: string): 'inputs' | 'outputs' | 'props' | undefined {
  if (type === 'graphInput') return 'inputs';
  if (type === 'graphOutput') return 'outputs';
  if (type === 'graphProp') return 'props';
}

export function setNodeProperty(
  graph: Graph,
  name: string,
  definition: PropDefinition,
  value: unknown,
): Graph {
  return {
    ...graph,
    nodes: graph.nodes.map((node) => {
      if (node.name !== name) return node;
      const props = node.props ?? [];
      return {
        ...node,
        props: props.some((prop) => prop.name === definition.name)
          ? props.map((prop) => (prop.name === definition.name ? { ...prop, value } : prop))
          : [...props, { name: definition.name, type: definition.type, value }],
      };
    }),
  };
}

export function renameNode(graph: Graph, node: Node, value: string): Graph {
  const name = value.trim();
  const previous = authoredName(node);
  if (!name) throw new Error('Enter a name.');
  if (name === previous) return graph;
  const field = boundaryField(node);
  const list = boundaryList(node.type);
  if (field && list) {
    if (
      graph.nodes.some(
        (other) => other !== node && other.type === node.type && authoredName(other) === name,
      ) ||
      graph[list]?.some((port) => port.name === name)
    ) {
      throw new Error(`The name "${name}" is already in use.`);
    }
    const next = setNodeProperty(graph, node.name, { name: field, type: 'string' }, name);
    const ports = graph[list];
    const typeField = list === 'props' ? 'propType' : 'portType';
    const type = node.props?.find((prop) => prop.name === typeField)?.value;
    return {
      ...next,
      [list]: ports?.some((port) => port.name === previous)
        ? ports.map((port) => (port.name === previous ? { ...port, name } : port))
        : [...(ports ?? []), { name, type: typeof type === 'string' ? type : 'json' }],
    };
  }
  if (graph.nodes.some((other) => other.name === name)) {
    throw new Error(`The name "${name}" is already in use.`);
  }
  const rewire = (end: EdgeEndpoint) => (end.node === node.name ? { ...end, node: name } : end);
  return {
    ...graph,
    nodes: graph.nodes.map((other) => (other === node ? { ...other, name } : other)),
    edges: graph.edges.map((edge) => ({
      ...edge,
      src: rewire(edge.src),
      dst: rewire(edge.dst),
    })),
    ...(graph.groups && {
      groups: graph.groups.map((group) => ({
        ...group,
        nodes: group.nodes.map((member) => (member === node.name ? name : member)),
      })),
    }),
  };
}

export function removeNode(graph: Graph, node: Node): Graph {
  const list = boundaryList(node.type);
  return {
    ...graph,
    nodes: graph.nodes.filter((other) => other.name !== node.name),
    edges: graph.edges.filter(({ src, dst }) => src.node !== node.name && dst.node !== node.name),
    ...(graph.groups && {
      groups: graph.groups.map((group) => ({
        ...group,
        nodes: group.nodes.filter((member) => member !== node.name),
      })),
    }),
    ...(list &&
      graph[list] && {
        [list]: graph[list].filter((port) => port.name !== authoredName(node)),
      }),
  };
}

export function nextName(graph: Graph, type: string) {
  const base = type.split(':').at(-1) ?? type;
  const existing = new Set(graph.nodes.map((node) => node.name));
  const list = boundaryList(type);
  if (list) {
    for (const node of graph.nodes) {
      if (node.type === type) existing.add(authoredName(node));
    }
    for (const { name } of graph[list] ?? []) existing.add(name);
  }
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

/** The props that a node's function declares. Its other values belong to its inputs. */
export function declaredProps(graph: Graph, node: Node, fromCatalog?: PropDefinition[]): PropDefinition[] {
  return (
    fromCatalog ??
    graph.definitions?.find(({ category, name }) =>
      [`${category}:${name}`, `${category}/${name}`].includes(node.type),
    )?.props ??
    []
  );
}
