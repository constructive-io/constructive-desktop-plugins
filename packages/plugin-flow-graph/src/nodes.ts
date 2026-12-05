import {
  derivePorts,
  derivePropDefinitions,
  GRAPH_INPUT,
  GRAPH_OUTPUT,
  GRAPH_PROP,
  type Json,
  leaf,
  linksOf,
  parentScope,
  portNameOf,
  type PropDefinition,
  propNameOf,
  propsOf,
  type PropsOf,
  resolveRef,
  type Scope,
  SUBNET,
  definitionType,
  findDefinition,
} from '@constructive-desktop/plugin-workspace/kit';
import type { Edge, Graph, Node, NodeDefinition } from '@fbp/types';

export const ID = 'graph';

// The node types of the sample flow: what goes in, what can be set, and what
// comes out.
export type NodeType = {
  summary: string;
  inputs: string[];
  // What can be set on a node, as FBP property definitions.
  props: readonly PropDefinition[];
  run(inputs: Record<string, Json>, params: Record<string, Json>): Json;
};

// A node type whose `run` gets each parameter as the type its definition
// gives it: a number, text, or one of its options.
const nodeType = <const D extends readonly PropDefinition[]>(type: {
  summary: string;
  inputs: string[];
  props: D;
  run(inputs: Record<string, Json>, params: PropsOf<D>): Json;
}) => type as NodeType;

const number = (value: Json) => Number(value ?? 0);

export const NODE_TYPES: Record<string, NodeType> = {
  number: nodeType({
    summary: 'A number.',
    inputs: [],
    props: [{ name: 'value', type: 'number', default: 0 }],
    run: (_, { value }) => value,
  }),
  math: nodeType({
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
  }),
  format: nodeType({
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
          ? inputs.in.toFixed(decimals)
          : (inputs.in ?? '')
      }${suffix}`,
  }),
  output: nodeType({
    summary: 'The result of the flow.',
    inputs: ['in'],
    props: [],
    run: (inputs) => inputs.in ?? null,
  }),
  // The boundary of a subnet: what it takes, gives and lets be set. Their
  // values come from the subnet they are in, so `evaluate` gives them.
  [GRAPH_INPUT]: nodeType({
    summary: 'A value coming into the subnet.',
    inputs: [],
    props: [
      { name: 'portName', type: 'string', default: '' },
      { name: 'dataType', type: 'string', default: 'json' },
    ],
    run: () => null,
  }),
  [GRAPH_OUTPUT]: nodeType({
    summary: 'The value the subnet gives.',
    // `value`, as FBP names what a graphOutput takes.
    inputs: ['value'],
    props: [
      { name: 'portName', type: 'string', default: '' },
      { name: 'dataType', type: 'string', default: 'json' },
    ],
    run: (inputs) => inputs.value ?? null,
  }),
  [GRAPH_PROP]: nodeType({
    summary: 'A parameter of the subnet, and how its field is shown.',
    inputs: [],
    props: [
      { name: 'propName', type: 'string', default: '' },
      {
        name: 'dataType',
        type: 'string',
        default: 'json',
        options: ['number', 'integer', 'string', 'boolean', 'json'],
      },
      { name: 'default', type: 'json' },
      { name: 'label', type: 'string', default: '' },
      { name: 'description', type: 'string', default: '' },
      { name: 'group', type: 'string', default: '' },
      { name: 'row', type: 'string', default: '' },
      { name: 'order', type: 'json' },
      { name: 'options', type: 'json' },
      { name: 'schema', type: 'json' },
      { name: 'required', type: 'boolean', default: false },
    ],
    run: () => null,
  }),
};

export const BOUNDARY = [GRAPH_INPUT, GRAPH_OUTPUT, GRAPH_PROP];
// A plugin adds a node type of its own: what it takes, what can be set on it
// and what it computes. From then on it is added, set, run, listed and
// checked as the ones above are. Gives the way to take it out again.
export function registerNodeType(name: string, type: NodeType): () => void {
  if (!/^[\w-]+$/.test(name))
    throw new Error('A node type name is letters, digits, - or _.');
  if (name === SUBNET || isNodeType(name))
    throw new Error(`There is already a node type "${name}".`);
  NODE_TYPES[name] = type;
  return () => {
    if (NODE_TYPES[name] === type) delete NODE_TYPES[name];
  };
}

// A subnet made into a type is kept once, as a node of the folder
// /definitions named as the type is: its nodes and wires are what every node
// of that type runs. Such a node (an instance) holds only its own values, and
// its type is the FBP one for a definition, category:name (asset:pricing).
// `defineSubnet`, `instanceToSubnet` and `findDefinition` of @fbp/spec do the
// converting and the looking up: to them the folder is the `definitions` of
// the graph, each node of it the graph of one definition.
export const TYPES = 'definitions';
export const ASSET = 'asset';
export const typeName = (name: string) =>
  definitionType({ category: ASSET, name });
export const definitionsOf = (types: Node[]): NodeDefinition[] =>
  types.map((type) => ({
    context: '',
    category: ASSET,
    name: type.name,
    graph: {
      name: type.name,
      nodes: type.nodes ?? [],
      edges: type.edges ?? [],
    },
  }));
// The node of /definitions a definition is kept as.
export const typeOfDefinition = (definition: NodeDefinition): Node => ({
  name: definition.name,
  type: SUBNET,
  nodes: definition.graph?.nodes ?? [],
  edges: definition.graph?.edges ?? [],
});
// A node type there is, by its own name only: not `constructor`.
export const isNodeType = (type: string) => Object.hasOwn(NODE_TYPES, type);
export const definitionOf = (node: Node, types: Node[]) => {
  const found = findDefinition({ definitions: definitionsOf(types) }, node);
  return found && types.find((type) => type.name === found.name);
};

// The port a node gives its value on, as FBP names it: `value` for a node on
// the boundary of a subnet, the port the output node inside names for a
// subnet or a node of a type made from one, and `out` for every other node.
export const outOf = (node: Node, types: Node[] = []): string => {
  if (BOUNDARY.includes(node.type)) return 'value';
  const body = node.type === SUBNET ? node : definitionOf(node, types);
  const out = body?.nodes?.find((n) => n.type === GRAPH_OUTPUT);
  return (out && (portNameOf(out) || out.name)) || 'out';
};

// What a node takes and lets be set. A subnet has no type of its own: both
// are read from the boundary nodes inside it, and for an instance from the
// ones inside its definition.
export function typeOf(
  node: Node,
  types: Node[] = []
): Pick<NodeType, 'summary' | 'inputs' | 'props'> {
  const body = node.type === SUBNET ? node : definitionOf(node, types);
  if (!body)
    return isNodeType(node.type)
      ? NODE_TYPES[node.type]
      : {
          summary: `A ${node.type} node, a type that is not there.`,
          inputs: [],
          props: [],
        };
  return {
    summary:
      body === node
        ? 'A subnet: nodes kept together as one.'
        : `A ${body.name}: a subnet made into a type.`,
    inputs: derivePorts(body).inputs.map((port) => port.name),
    props: derivePropDefinitions(body),
  };
}

// Where a level of the flow is in the workspace: /graph, /graph/pricing.
export const pathOf = (scope: string) => `/${ID}${scope && `/${scope}`}`;

// Every type a node can be, as FBP node definitions: the ones registered,
// and the subnets made into types (`types`, the nodes of /definitions) with
// what each takes and lets be set. `validateGraph` and any other FBP tool
// check a flow against them.
export const nodeDefinitions = (types: Node[] = []): NodeDefinition[] => [
  ...Object.entries(NODE_TYPES).map(([name, type]) => ({
    context: '',
    category: 'core',
    name,
    description: type.summary,
    inputs: type.inputs.map((input) => ({
      name: input,
      type: 'json',
      optional: true,
    })),
    outputs: [{ name: outOf({ name, type: name }), type: 'json' }],
    props: type.props.map((prop) => ({
      ...prop,
      options: prop.options && [...prop.options],
    })),
  })),
  ...definitionsOf(types).map((definition, at) => {
    const type = typeOf({ ...types[at], type: SUBNET });
    return {
      ...definition,
      description: type.summary,
      inputs: type.inputs.map((input) => ({
        name: input,
        type: 'json',
        optional: true,
      })),
      outputs: [{ name: outOf({ ...types[at], type: SUBNET }), type: 'json' }],
      props: type.props.map((prop) => ({
        ...prop,
        options: prop.options && [...prop.options],
      })),
    };
  }),
];

// What "add-node" takes at a level of the flow, each with what it is: the
// canvas, the command line and the command palette all list these.
export const addable = (types: Node[], scope: string) =>
  [
    ...Object.entries(NODE_TYPES).map(([value, type]) => ({
      value,
      detail: type.summary,
    })),
    { value: SUBNET, detail: 'An empty subnet.' },
    ...types.map((type) => ({
      value: type.name,
      detail: `A ${type.name}: a subnet made into a type.`,
    })),
    // The boundary of a subnet is added inside one.
  ].filter(({ value }) => Boolean(scope) || !BOUNDARY.includes(value));

export const sourceOf = (graph: Scope, node: string, port: string) =>
  graph.edges.find(
    (edge: Edge) => edge.dst.node === node && edge.dst.port === port
  )?.src.node ?? null;

// The wires a level of the flow does not store: a parameter that refers to
// another node of it (/graph/price, or ./price) is fed by it, as if wired.
export const refsIn = (graph: Scope, scope = '') =>
  linksOf(graph.nodes, pathOf(scope));

// The value of every node, each computed once from the nodes wired into it.
// A node inside a subnet is named by its path in the flow: pricing/tax.
// `read` gives the value a parameter refers to outside the flow, such as
// /workspace.focus. Throws when the flow has a loop or a node gives no usable
// number.
// `types` are the definitions an instance runs.
export function evaluate(
  graph: Graph,
  read: (ref: string) => Json | undefined = () => undefined,
  types: Node[] = []
): Record<string, Json> {
  const all: Record<string, Json> = {};
  // The values of one level. `outer` is what the subnet it is was given.
  const level = (
    scope: Scope,
    at: string,
    outer?: { inputs: Record<string, Json>; params: Record<string, Json> },
    // The types being run above this level: one cannot hold itself.
    running: string[] = [],
    // The instance this level is inside of, whose nodes are kept in its type.
    stored?: { at: string; type: string }
  ) => {
    const values = new Map<string, Json>();
    const refs = refsIn(scope, at);
    const visit = (name: string, path: string[]): Json => {
      if (values.has(name)) return values.get(name);
      if (path.includes(name))
        throw new Error(`${[...path, name].join(' -> ')} is a loop.`);
      const node = scope.nodes.find((n) => n.name === name);
      const key = at ? `${at}/${name}` : name;
      if (!node) throw new Error(`The flow has no node "${key}".`);
      const type = typeOf(node, types);
      const definition = definitionOf(node, types);
      if (!definition && node.type !== SUBNET && !isNodeType(node.type))
        throw new Error(
          `${key} is a ${node.type} node, a type that is not there.`
        );
      if (definition && running.includes(definition.name))
        throw new Error(
          `${key} is a ${definition.name} inside a ${definition.name}.`
        );
      const inputs: Record<string, Json> = {};
      for (const port of type.inputs) {
        const from = sourceOf(scope, name, port);
        if (from) inputs[port] = visit(from, [...path, name]);
      }
      const params: Record<string, Json> = propsOf(node, type.props, (ref) => {
        const full = resolveRef(ref, pathOf(at));
        if (refs.some((r) => r.dst.node === name && r.src.node === leaf(full)))
          return parentScope(full) === pathOf(at) &&
            scope.nodes.some((n) => n.name === leaf(full))
            ? visit(leaf(full), [...path, name])
            : fail(key, ref);
        const held = stored && pathOf(stored.at);
        const value = read(
          held && full.startsWith(`${held}/`)
            ? `/${TYPES}/${stored.type}${full.slice(held.length)}`
            : full
        );
        return value === undefined ? fail(key, ref) : value;
      });
      const value =
        node.type === SUBNET
          ? inside(node, key, { inputs, params }, running, stored)
          : definition
            ? inside(
                definition,
                key,
                { inputs, params },
                [...running, definition.name],
                { at: key, type: definition.name }
              )
            : node.type === GRAPH_INPUT
              ? (outer?.inputs[portNameOf(node)] ?? null)
              : node.type === GRAPH_PROP
                ? outer
                  ? (outer.params[propNameOf(node)] ?? null)
                  : params.default
                : NODE_TYPES[node.type].run(inputs, params);
      if (typeof value === 'number' && !Number.isFinite(value))
        throw new Error(`${key} has no finite result.`);
      values.set(name, value);
      all[key] = value;
      return value;
    };
    for (const node of scope.nodes) visit(node.name, []);
    return values;
  };
  // A subnet gives what its output node gets.
  const inside = (
    node: Node,
    at: string,
    outer: { inputs: Record<string, Json>; params: Record<string, Json> },
    running: string[],
    stored?: { at: string; type: string }
  ): Json => {
    const values = level(
      { nodes: node.nodes ?? [], edges: node.edges ?? [] },
      at,
      outer,
      running,
      stored
    );
    const out = node.nodes?.find((n) => n.type === GRAPH_OUTPUT);
    return out ? (values.get(out.name) ?? null) : null;
  };
  const fail = (name: string, ref: string): never => {
    throw new Error(`${name} refers to ${ref}, which is not there.`);
  };
  level(graph, '');
  return all;
}
