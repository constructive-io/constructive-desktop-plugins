import { GRAPH_INPUT, GRAPH_OUTPUT, GRAPH_PROP, storedValue } from '@fbp/spec';
import type { Edge, PortRef as EdgeEndpoint, Graph, Node, PortDef as Port, PropDef as PropDefinition } from '@fbp/spec';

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

function prop(value: unknown) {
  return named(value) && (value.type === undefined || typeof value.type === 'string');
}

function edge(value: unknown) {
  return object(value) && endpoint(value.src) && endpoint(value.dst);
}

function node(value: unknown): boolean {
  return named(value) && typeof value.type === 'string' && validContents(value);
}

function validContents(value: Record<string, unknown>) {
  return (
    optionalList(value.nodes, node) &&
    optionalList(value.edges, edge) &&
    optionalList(value.props, prop)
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
  if (node.type === GRAPH_PROP) return 'propName';
  if (node.type === GRAPH_INPUT || node.type === GRAPH_OUTPUT) return 'portName';
}

export function authoredName(node: Node): string {
  const field = boundaryField(node);
  const value = field && node.props?.find((prop) => prop.name === field)?.value;
  return typeof value === 'string' && value ? value : node.name;
}

export function setNodeProperty(
  graph: Graph,
  name: string,
  definition: PropDefinition,
  given: unknown,
): Graph {
  // A value shaped like a reference or a literal is saved as a literal, as in FBP.
  const value = storedValue(given);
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
  if (field) {
    if (
      graph.nodes.some(
        (other) => other !== node && other.type === node.type && authoredName(other) === name,
      )
    ) {
      throw new Error(`The name "${name}" is already in use.`);
    }
    return setNodeProperty(graph, node.name, { name: field, type: 'string' }, name);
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
  };
}

export function removeNode(graph: Graph, node: Node): Graph {
  return {
    ...graph,
    nodes: graph.nodes.filter((other) => other.name !== node.name),
    edges: graph.edges.filter(({ src, dst }) => src.node !== node.name && dst.node !== node.name),
  };
}

export function nextName(graph: Graph, type: string) {
  const base = type.split(':').at(-1) ?? type;
  const existing = new Set(graph.nodes.map((node) => node.name));
  for (const node of graph.nodes) {
    if (node.type === type && boundaryField(node)) existing.add(authoredName(node));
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
  // An input no definition declares (a template's placeholder) is known only
  // by its wire, so the node keeps it as a prop with no value yet.
  const { node: name, port } = removed.dst;
  return {
    ...graph,
    edges: graph.edges.filter((edge) => edge !== removed),
    nodes: graph.nodes.map((node) =>
      node.name !== name ||
      node.nodes ||
      boundaryField(node) ||
      node.props?.some((prop) => prop.name === port)
        ? node
        : { ...node, props: [...(node.props ?? []), { name: port, type: 'json' }] },
    ),
  };
}

export function ports(
  graph: Graph,
  node: Node,
  direction: 'inputs' | 'outputs',
  fromCatalog?: Port[],
  props?: PropDefinition[],
): Port[] {
  const definition = graph.definitions?.find((def) => `${def.category}:${def.name}` === node.type);
  const declared = [...(fromCatalog ?? []), ...(definition?.[direction] ?? [])];
  const all = new Map(declared.map((port) => [port.name, port]));
  // A value of a node that is not one of its function's props is an input's:
  // the input stays when its wire is replaced by a typed value or taken away.
  if (direction === 'inputs' && !node.nodes && !boundaryField(node)) {
    const known = fromCatalog || definition;
    const settings = declaredProps(graph, node, props);
    for (const prop of node.props ?? []) {
      if (
        (known || prop.value === undefined) &&
        !all.has(prop.name) &&
        !settings.some((setting) => setting.name === prop.name)
      ) {
        all.set(prop.name, { name: prop.name, type: prop.type ?? 'json' });
      }
    }
  }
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
