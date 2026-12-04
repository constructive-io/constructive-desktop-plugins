import type {
  Edge,
  EdgeEndpoint,
  Graph,
  Node,
  Port,
  PropDefinition,
} from '@fbp/types';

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

export function deriveInterface<T extends Graph>(
  graph: T,
  previous?: Graph,
): T {
  function derive<T extends Port | PropDefinition>(
    entries: T[],
    kind: string,
  ): T[] {
    const nodes = graph.nodes.filter((node) => node.type === kind);
    const oldNames = new Set(
      previous?.nodes.filter((node) => node.type === kind).map(authoredName),
    );
    const names = new Set(nodes.map(authoredName));
    const retained = (entries ?? []).filter(
      (port) => !oldNames.has(port.name) && !names.has(port.name),
    );
    return [
      ...retained,
      ...nodes.map((node) => {
        const name = authoredName(node);
        const existing = entries?.find((port) => port.name === name);
        const valueType = node.props?.find((prop) =>
          ['valueType', 'portType', 'propType'].includes(prop.name),
        )?.value;
        const fallback = node.props?.find(
          (prop) => prop.name === 'default',
        )?.value;
        return {
          ...existing,
          name,
          type:
            typeof valueType === 'string'
              ? valueType
              : (existing?.type ?? 'any'),
          ...(fallback != null && { default: fallback }),
        } as T;
      }),
    ];
  }
  return {
    ...graph,
    inputs: derive(graph.inputs, 'graphInput'),
    outputs: derive(graph.outputs, 'graphOutput'),
    props: derive(graph.props, 'graphProp'),
  };
}

/** The inputs and outputs to show on a node. A group takes them from what is inside it. */
export function nodePorts(graph: Graph, node: Node, fn?: FunctionDefinition) {
  const source = node.nodes
    ? deriveInterface({ ...node, nodes: node.nodes, edges: node.edges ?? [] })
    : node;
  const valueType =
    boundaryField(node) && node.props?.find(({ name }) => name === 'valueType')?.value;
  const typed = (entries: Port[]) =>
    typeof valueType === 'string'
      ? entries.map((port) => (port.name === 'value' ? { ...port, type: valueType } : port))
      : entries;
  return {
    inputs: typed(ports(graph, source, 'inputs', fn?.inputs)),
    outputs: typed(ports(graph, source, 'outputs', fn?.outputs)),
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
    graph: deriveInterface(
      {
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
      graph,
    ),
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
    graph.nodes.filter(({ type }) => ['graphInput', 'graphProp'].includes(type)).map(({ name }) => name),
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
      const col = node.type === 'graphOutput' ? last : layers.get(node.name);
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
    { ...node, nodes: node.nodes, edges: node.edges ?? [], props: node.props },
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
  const derived = deriveInterface(contents, previous);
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
    const src = endpoint(edge.src, 'graphOutput', derived.outputs);
    const dst = endpoint(edge.dst, 'graphInput', derived.inputs);
    return src && dst ? [{ ...edge, src, dst }] : [];
  });
  return {
    ...root,
    edges,
    nodes: root.nodes.map((node) =>
      node === old ? { ...node, ...derived } : node,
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
    const kind = a ? 'graphOutput' : 'graphInput';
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
        target?.[a ? 'outputs' : 'inputs']?.find(
          (port) => port.name === end.port,
        )?.type ?? 'any';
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
  const subnet = deriveInterface(layoutGraph({ name, nodes, edges }, functions));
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
    graph: deriveInterface(
      {
        ...graph,
        nodes: [
          ...graph.nodes.filter((node) => !selected.has(node.name)),
          { ...subnet, type: 'subnet', meta: center },
        ],
        edges: [
          ...new Map(outside.map((edge) => [edgeKey(edge), edge])).values(),
        ],
        groups: graph.groups?.map((group) => ({
          ...group,
          nodes: [
            ...new Set(
              group.nodes.map((member) =>
                selected.has(member) ? name : member,
              ),
            ),
          ],
        })),
      },
      graph,
    ),
  };
}
