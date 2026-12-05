import { GRAPH_INPUT, GRAPH_OUTPUT, GRAPH_PROP, plainValue, SUBNET } from '@fbp/spec';
import type { Edge, PortRef as EdgeEndpoint, Graph, Node, PortDef as Port, PropDef as PropDefinition } from '@fbp/spec';

import type { FunctionDefinition } from './flows-api.ts';
import {
  authoredName,
  boundaryField,
  edgeKey,
  nextName,
  PORT_ROW,
  PORT_Y,
  ports,
  position,
} from './graph-model.ts';

/**
 * What a graph takes, gives and lets be set. Nothing of it is stored: it is
 * read from the boundary nodes inside the graph.
 */
export function interfaceOf(graph: Pick<Graph, 'nodes'>) {
  const derive = (kind: string) =>
    graph.nodes
      .filter((node) => node.type === kind)
      .map((node) => {
        const valueType = node.props?.find((prop) =>
          ['valueType', 'portType', 'propType'].includes(prop.name),
        )?.value;
        const fallback = plainValue(node.props?.find((prop) => prop.name === 'default')?.value);
        return {
          name: authoredName(node),
          type: typeof valueType === 'string' ? valueType : 'any',
          ...(fallback != null && { default: fallback }),
          ...Object.fromEntries(
            (node.props ?? [])
              .filter((prop) => ['optional', 'multi'].includes(prop.name) && prop.value === true)
              .map((prop) => [prop.name, true]),
          ),
        };
      });
  return {
    inputs: derive(GRAPH_INPUT) as Port[],
    outputs: derive(GRAPH_OUTPUT) as Port[],
    props: derive(GRAPH_PROP) as PropDefinition[],
  };
}

/** The inputs and outputs to show on a node. A group takes them from what is inside it. */
export function nodePorts(graph: Graph, node: Node, fn?: FunctionDefinition) {
  const inside = node.nodes ? interfaceOf({ nodes: node.nodes }) : undefined;
  const valueType =
    boundaryField(node) && node.props?.find(({ name }) => name === 'valueType')?.value;
  const typed = (entries: Port[]) =>
    typeof valueType === 'string'
      ? entries.map((port) => (port.name === 'value' ? { ...port, type: valueType } : port))
      : entries;
  return {
    inputs: typed(ports(graph, node, 'inputs', inside?.inputs ?? fn?.inputs, fn?.props)),
    outputs: typed(ports(graph, node, 'outputs', inside?.outputs ?? fn?.outputs)),
  };
}

export function copySelection(graph: Graph, selected: ReadonlySet<string>) {
  return {
    nodes: graph.nodes
      .filter(({ name }) => selected.has(name))
      .map((node) => ({
        ...node,
        meta: { ...node.meta, ...position(node, graph.nodes.indexOf(node)) },
      })),
    edges: graph.edges.filter(
      ({ src, dst }) => selected.has(src.node) && selected.has(dst.node),
    ),
  };
}

export function pasteSelection(
  graph: Graph,
  copied: ReturnType<typeof copySelection>,
) {
  const nodes = [...graph.nodes];
  const names = new Map<string, string>();
  for (const source of copied.nodes) {
    const node = structuredClone(source);
    const name = nextName({ ...graph, nodes }, node.type);
    const field = boundaryField(node);
    if (field) {
      const base = authoredName(node);
      let alias = base;
      let suffix = 2;
      while (
        nodes.some(
          (other) => other.type === node.type && authoredName(other) === alias,
        )
      ) {
        alias = `${base}${suffix++}`;
      }
      node.props = [
        ...(node.props ?? []).filter((prop) => prop.name !== field),
        { name: field, type: 'string', value: alias },
      ];
    }
    names.set(node.name, name);
    nodes.push({
      ...node,
      name,
      meta: {
        ...node.meta,
        x: (node.meta?.x ?? 0) + 50,
        y: (node.meta?.y ?? 0) + 50,
      },
    });
  }
  const remap = (end: EdgeEndpoint) => ({ ...end, node: names.get(end.node) });
  return {
    graph: {
        ...graph,
        nodes,
        edges: [
          ...graph.edges,
          ...copied.edges.map((edge) => ({
            ...edge,
            src: remap(edge.src),
            dst: remap(edge.dst),
          })),
        ],
      },
    selected: new Set(names.values()),
  };
}

export function moveSelection(
  graph: Graph,
  selected: ReadonlySet<string>,
  dx: number,
  dy: number,
): Graph {
  return {
    ...graph,
    nodes: graph.nodes.map((node, index) => {
      if (!selected.has(node.name)) return node;
      const { x, y } = position(node, index);
      return { ...node, meta: { ...node.meta, x: x + dx, y: y + dy } };
    }),
  };
}

type Functions = ReadonlyMap<string, FunctionDefinition>;

export function nodeHeight({ inputs, outputs }: ReturnType<typeof nodePorts>) {
  return PORT_Y + PORT_ROW * Math.max(1, inputs.length, outputs.length);
}

export function layoutGraph(graph: Graph, functions: Functions): Graph {
  const remaining = new Set(graph.nodes.map(({ name }) => name));
  const sources = new Set(
    graph.nodes.filter(({ type }) => [GRAPH_INPUT, GRAPH_PROP].includes(type)).map(({ name }) => name),
  );
  const layers = new Map<string, number>();
  const edges = graph.edges.filter(
    ({ src, dst }) => remaining.has(src.node) && remaining.has(dst.node),
  );
  while (remaining.size) {
    const ready = [...remaining].filter(
      (name) =>
        !edges.some(
          ({ src, dst }) => dst.node === name && remaining.has(src.node),
        ),
    );
    for (const name of ready.length ? ready : [[...remaining][0]]) {
      layers.set(
        name,
        Math.max(
          sources.size && !sources.has(name) ? 1 : 0,
          ...edges
            .filter(({ dst }) => dst.node === name)
            .map(({ src }) => (layers.get(src.node) ?? -1) + 1),
        ),
      );
      remaining.delete(name);
    }
  }
  const last = Math.max(0, ...layers.values()) + 1;
  const rowBottom = new Map<number, number>();
  return {
    ...graph,
    nodes: graph.nodes.map((node) => {
      const col = node.type === GRAPH_OUTPUT ? last : layers.get(node.name);
      const y = rowBottom.get(col) ?? 40;
      rowBottom.set(
        col,
        y +
          Math.max(200, 60 + nodeHeight(nodePorts(graph, node, functions.get(node.type)))),
      );
      return {
        ...node,
        meta: { ...node.meta, x: 40 + 300 * col, y },
      };
    }),
  };
}

export function layoutSelection(
  graph: Graph,
  selected: ReadonlySet<string>,
  functions: Functions,
): Graph {
  if (!selected.size) return graph;
  const positions = new Map(
    layoutGraph({ ...graph, ...copySelection(graph, selected) }, functions).nodes.map(
      ({ name, meta }) => [name, meta],
    ),
  );
  return {
    ...graph,
    nodes: graph.nodes.map((node) =>
      positions.has(node.name)
        ? { ...node, meta: positions.get(node.name) }
        : node,
    ),
  };
}

export function graphAtPath(graph: Graph, path: string[]): Graph {
  const [name, ...rest] = path;
  if (name === undefined) return graph;
  const node = graph.nodes.find((node) => node.name === name);
  if (!node?.nodes) return graph;
  return graphAtPath(
    { name: node.name, nodes: node.nodes, edges: node.edges ?? [] },
    rest,
  );
}

export function replaceAtPath(root: Graph, path: string[], next: Graph): Graph {
  const [name, ...rest] = path;
  if (name === undefined) return next;
  const old = root.nodes.find((node) => node.name === name);
  if (!old?.nodes) return root;
  const contents = replaceAtPath(
    { ...old, nodes: old.nodes, edges: old.edges ?? [] },
    rest,
    next,
  );
  const previous = { ...old, nodes: old.nodes, edges: old.edges ?? [] };
  const derived = interfaceOf(contents);
  const edges = root.edges.flatMap((edge) => {
    function endpoint(end: EdgeEndpoint, kind: string, ports: Port[]) {
      if (end.node !== name) return end;
      const oldBoundary = previous.nodes.find(
        (node) => node.type === kind && authoredName(node) === end.port,
      );
      const current =
        oldBoundary &&
        contents.nodes.find(
          (node) => node.name === oldBoundary.name && node.type === kind,
        );
      const port = current ? authoredName(current) : end.port;
      return ports.some((entry) => entry.name === port)
        ? { ...end, port }
        : null;
    }
    const src = endpoint(edge.src, GRAPH_OUTPUT, derived.outputs);
    const dst = endpoint(edge.dst, GRAPH_INPUT, derived.inputs);
    return src && dst ? [{ ...edge, src, dst }] : [];
  });
  return {
    ...root,
    edges,
    nodes: root.nodes.map((node) =>
      node === old
        ? { ...node, nodes: contents.nodes, edges: contents.edges }
        : node,
    ),
  };
}

export function collapseSelection(graph: Graph, selected: ReadonlySet<string>, functions: Functions) {
  const picked = copySelection(graph, selected);
  if (!picked.nodes.length) return null;
  const name = nextName(graph, 'subnet');
  const nodes: Node[] = [...picked.nodes];
  const edges = [...picked.edges];
  const outside: Edge[] = [];
  const boundary = new Map<string, Node>();
  for (const edge of graph.edges) {
    const a = selected.has(edge.src.node);
    const b = selected.has(edge.dst.node);
    if (a && b) continue;
    if (!a && !b) {
      outside.push(edge);
      continue;
    }
    const end = a ? edge.src : edge.dst;
    const kind = a ? GRAPH_OUTPUT : GRAPH_INPUT;
    const key = JSON.stringify([kind, end.node, end.port]);
    let port = boundary.get(key);
    if (!port) {
      const aliases = new Set(
        nodes.filter((node) => node.type === kind).map(authoredName),
      );
      let i = 1;
      const prefix = a ? 'output' : 'input';
      while (aliases.has(`${prefix}${i}`)) i++;
      const alias = `${prefix}${i}`;
      const target = picked.nodes.find((node) => node.name === end.node);
      const type =
        (target &&
          nodePorts(graph, target, functions.get(target.type))[
            a ? 'outputs' : 'inputs'
          ].find((port) => port.name === end.port)?.type) ??
        'any';
      port = {
        name: nextName({ ...graph, nodes }, kind),
        type: kind,
        props: [
          { name: 'portName', type: 'string', value: alias },
          { name: 'valueType', type: 'string', value: type },
        ],
      };
      nodes.push(port);
      boundary.set(key, port);
      const wire = { node: port.name, port: 'value' };
      edges.push({ src: a ? end : wire, dst: a ? wire : end });
    }
    const outer = { node: name, port: authoredName(port) };
    outside.push({
      ...edge,
      src: a ? outer : edge.src,
      dst: b ? outer : edge.dst,
    });
  }
  const subnet = layoutGraph({ name, nodes, edges }, functions);
  const center = {
    x: Math.round(
      picked.nodes.reduce((sum, node) => sum + node.meta.x, 0) /
        picked.nodes.length,
    ),
    y: Math.round(
      picked.nodes.reduce((sum, node) => sum + node.meta.y, 0) /
        picked.nodes.length,
    ),
  };
  return {
    name,
    graph: {
        ...graph,
        nodes: [
          ...graph.nodes.filter((node) => !selected.has(node.name)),
          { name, type: SUBNET, meta: center, nodes: subnet.nodes, edges: subnet.edges },
        ],
        edges: [
          ...new Map(outside.map((edge) => [edgeKey(edge), edge])).values(),
        ],
      },
  };
}
