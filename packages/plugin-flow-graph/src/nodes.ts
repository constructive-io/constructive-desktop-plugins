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
  resolveRef,
  type Scope,
  SUBNET,
  definitionType,
  findDefinition,
  valueAt,
} from '@constructive-desktop/plugin-workspace/kit';
import { mathDefinitions, type NodeDefinitionWithImpl } from '@fbp/evaluator';
import { isRef, plainValue, unwiredInput } from '@fbp/spec';
import type { Edge, Graph, Node, NodeDefinition } from '@fbp/types';

export const ID = 'graph';

// Node types are FBP node definitions, and a node names its type the FBP
// way, category:name (math:add). Nothing here is found by a name of its own:
//   core:       what a flow is built of: subnet, graphInput, graphOutput,
//               graphProp. They are @fbp/spec's, as are their names.
//   const:, math:  the nodes @fbp/evaluator ships, used as they are.
//   workspace:  the nodes only Workspace has.
//   asset:      a subnet made into a type, kept in the graph's `definitions`.
// Every definition and the graph are of one context, the one FBP runs as
// JavaScript.
export const CONTEXT = 'js';
export const WORKSPACE = 'workspace';
export const ASSET = 'asset';

// A node type: an FBP definition with the function that computes it. A node
// gives one value, the first output its definition names.
export type NodeType = NodeDefinitionWithImpl;

export const typeId = (definition: Pick<NodeDefinition, 'category' | 'name'>) =>
  definitionType(definition);
export const typeName = (name: string) => typeId({ category: ASSET, name });

const own: NodeType[] = [
  {
    context: CONTEXT,
    category: WORKSPACE,
    name: 'format',
    description: 'Puts text before and after a value.',
    inputs: [{ name: 'in', type: 'any', optional: true }],
    outputs: [{ name: 'value', type: 'string' }],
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
    impl: (inputs, { prefix, suffix, decimals }) => ({
      value: `${prefix}${
        typeof inputs.in === 'number'
          ? inputs.in.toFixed(decimals)
          : (inputs.in ?? '')
      }${suffix}`,
    }),
  },
  {
    context: CONTEXT,
    category: WORKSPACE,
    name: 'output',
    description: 'The result of the flow.',
    inputs: [{ name: 'in', type: 'any', optional: true }],
    outputs: [{ name: 'value', type: 'any' }],
    impl: (inputs) => ({ value: inputs.in ?? null }),
  },
  {
    context: CONTEXT,
    category: WORKSPACE,
    name: 'command',
    description: 'Gives a workspace command, which runs when the flow has run.',
    inputs: [
      { name: 'in', type: 'any', optional: true },
      { name: 'when', type: 'any', optional: true },
    ],
    outputs: [{ name: 'value', type: 'any' }],
    props: [
      { name: 'line', type: 'string', default: '' },
      { name: 'when', type: 'boolean', default: true },
    ],
    // The line with {in} put in, or nothing when `when` is false, 0 or empty.
    impl: (inputs, { line, when }) => {
      // The text "false" is false, as it is when typed for the prop.
      const on = 'when' in inputs ? inputs.when : when;
      return {
        value:
          on && on !== 'false' && line
            ? String(line).replaceAll('{in}', String(inputs.in ?? ''))
            : null,
      };
    },
  },
];

// The type whose value is a command the workspace runs after the flow.
export const COMMAND = `${WORKSPACE}:command`;

// Every node type there is, by its type: FBP's, Workspace's, and the ones
// plugins add.
const REGISTRY = new Map<string, NodeType>(
  [...mathDefinitions, ...own].map((type) => [typeId(type), type])
);
export const nodeTypes = (): NodeType[] => [...REGISTRY.values()];

// The boundary of a subnet: what it takes, gives and lets be set. Their
// values come from the subnet they are in, so `evaluate` gives them.
type Shape = {
  summary: string;
  inputs: string[];
  props: readonly PropDefinition[];
};
const STRUCTURAL: Record<string, Shape> = {
  [GRAPH_INPUT]: {
    summary: 'A value coming into the subnet.',
    inputs: [],
    props: [
      { name: 'portName', type: 'string', default: '' },
      { name: 'dataType', type: 'string', default: 'json' },
    ],
  },
  [GRAPH_OUTPUT]: {
    summary: 'The value the subnet gives.',
    // `value`, as FBP names what a graphOutput takes.
    inputs: ['value'],
    props: [
      { name: 'portName', type: 'string', default: '' },
      { name: 'dataType', type: 'string', default: 'json' },
    ],
  },
  [GRAPH_PROP]: {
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
  },
};

export const BOUNDARY = [GRAPH_INPUT, GRAPH_OUTPUT, GRAPH_PROP];
const CORE = [SUBNET, ...BOUNDARY];
// The name in a type, for showing it: subnet for core:subnet.
export const nameOf = (type: string) => type.slice(type.indexOf(':') + 1);

// A plugin adds a node type of its own: an FBP definition of its own
// category, with what it computes. From then on it is added, set, run, listed
// and checked as the ones above are. Gives the way to take it out again.
export function registerNodeType(type: NodeType): () => void {
  // No "/" (it separates node paths) and no ":" (it separates category and name).
  if (
    ![type.context, type.category, type.name].every((part) =>
      /^[\w-]+$/.test(part)
    )
  )
    throw new Error(
      'A node type has a context, a category and a name of letters, digits, - or _.'
    );
  const id = typeId(type);
  if (type.category === 'core')
    throw new Error(`"${id}" is one of the types a flow is built of.`);
  if (type.category === ASSET)
    throw new Error(`"${ASSET}" is the category of subnets made into types.`);
  if (REGISTRY.has(id))
    throw new Error(`There is already a node type "${id}".`);
  if (!type.impl || type.outputs?.length !== 1)
    throw new Error('A node type computes one output.');
  REGISTRY.set(id, type);
  return () => {
    if (REGISTRY.get(id) === type) REGISTRY.delete(id);
  };
}

// The definition a node is of, found the FBP way, by its context, category
// and name: a registered one, or one of the graph's (`stored`), which is a
// subnet made into a type and holds the nodes every node of it runs.
export const definitionFor = (
  node: Pick<Node, 'type' | 'context'>,
  stored: NodeDefinition[] = []
): NodeType | undefined =>
  findDefinition(
    { context: CONTEXT, definitions: [...REGISTRY.values(), ...stored] },
    node
  );
// The same, when it is a subnet made into a type.
export const definitionOf = (node: Node, stored: NodeDefinition[]) => {
  const found = definitionFor(node, stored);
  return found?.graph ? found : undefined;
};
const bodyOf = (node: Node, stored: NodeDefinition[]): Scope | undefined =>
  node.type === SUBNET
    ? { nodes: node.nodes ?? [], edges: node.edges ?? [] }
    : definitionOf(node, stored)?.graph;

// The port a node gives its value on: `value` for a node on the boundary of
// a subnet, the port the output node inside names for a subnet or a node of a
// type made from one, and the one its definition names for every other node.
export const outOf = (node: Node, stored: NodeDefinition[] = []): string => {
  if (BOUNDARY.includes(node.type)) return 'value';
  const body = bodyOf(node, stored);
  if (!body) return definitionFor(node, stored)?.outputs?.[0]?.name ?? 'value';
  const out = body.nodes.find((n) => n.type === GRAPH_OUTPUT);
  return (out && (portNameOf(out) || out.name)) || 'value';
};

// What a node takes and lets be set. A subnet has no type of its own: both
// are read from the boundary nodes inside it, and for an instance from the
// ones inside its definition.
export function typeOf(node: Node, stored: NodeDefinition[] = []): Shape {
  if (Object.hasOwn(STRUCTURAL, node.type)) return STRUCTURAL[node.type];
  const body = bodyOf(node, stored);
  const found = definitionFor(node, stored);
  if (body)
    return {
      summary:
        node.type === SUBNET
          ? 'A subnet: nodes kept together as one.'
          : `A ${found!.name}: a subnet made into a type.`,
      inputs: derivePorts(body).inputs.map((port) => port.name),
      props: derivePropDefinitions(body),
    };
  if (!found)
    return {
      summary: `A ${node.type} node, a type that is not there.`,
      inputs: [],
      props: [],
    };
  return {
    summary: found.description ?? '',
    inputs: (found.inputs ?? []).map((port) => port.name),
    props: (found.props ?? []) as PropDefinition[],
  };
}

// Where a level of the flow is in the workspace: /graph, /graph/pricing.
export const pathOf = (scope: string) => `/${ID}${scope && `/${scope}`}`;

// Every type registered here, as FBP node definitions. With the graph's own
// definitions (the subnets made into types, kept in the graph) they are all
// a node can be: `validateGraph` and any other FBP tool check a flow against
// them, and the evaluator of FBP runs it with them.
export const nodeDefinitions = (): NodeType[] => [...REGISTRY.values()];

// What "add-node" takes at a level of the flow, each by its type and with
// the name a new node of it starts from and what it is: the canvas, the
// command line and the command palette all list these.
export const addable = (stored: NodeDefinition[], scope: string) => [
  ...[...REGISTRY.values()].map((type) => ({
    value: typeId(type),
    stem: type.name,
    detail: type.description ?? '',
  })),
  { value: SUBNET, stem: nameOf(SUBNET), detail: 'An empty subnet.' },
  // The boundary of a subnet is added inside one.
  ...(scope ? BOUNDARY : []).map((value) => ({
    value,
    stem: nameOf(value),
    detail: STRUCTURAL[value].summary,
  })),
  ...stored.map((type) => ({
    value: typeId(type),
    stem: type.name,
    detail: `A ${type.name}: a subnet made into a type.`,
  })),
];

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
// `stored` are the graph's definitions, which an instance runs.
// `given` is told each value a node type computed, in the order they ran.
export function evaluate(
  graph: Graph,
  read: (ref: string) => Json | undefined = () => undefined,
  stored: NodeDefinition[] = [],
  given?: (key: string, type: NodeType, value: Json) => void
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
    held?: { at: string; graph: Scope }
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
      const type = typeOf(node, stored);
      const found = definitionFor(node, stored);
      const definition = definitionOf(node, stored);
      if (!found && !CORE.includes(node.type))
        throw new Error(
          `${key} is a ${node.type} node, a type that is not there.`
        );
      if (definition && running.includes(definition.name))
        throw new Error(
          `${key} is a ${definition.name} inside a ${definition.name}.`
        );
      const resolve = (ref: string): Json => {
        const full = resolveRef(ref, pathOf(at));
        if (refs.some((r) => r.dst.node === name && r.src.node === leaf(full)))
          return parentScope(full) === pathOf(at) &&
            scope.nodes.some((n) => n.name === leaf(full))
            ? visit(leaf(full), [...path, name])
            : fail(key, ref);
        // Inside an instance, the nodes are the ones its definition holds.
        const inside = held && pathOf(held.at);
        const value =
          inside && full.startsWith(`${inside}/`)
            ? valueAt({ name: ID, ...held.graph }, full.slice(inside.length))
            : read(full);
        return value === undefined ? fail(key, ref) : value;
      };
      const inputs: Record<string, Json> = {};
      for (const port of type.inputs) {
        const from = sourceOf(scope, name, port);
        // An input with no wire takes the node's prop of its name, as in FBP.
        if (from) inputs[port] = visit(from, [...path, name]);
        else {
          const value = unwiredInput(node, port, found?.props) as Json;
          if (value !== undefined)
            inputs[port] = isRef(value)
              ? resolve(value.ref)
              : (plainValue(value) as Json);
        }
      }
      const params: Record<string, Json> = propsOf(node, type.props, resolve);
      const value =
        node.type === SUBNET
          ? within(
              { nodes: node.nodes ?? [], edges: node.edges ?? [] },
              key,
              { inputs, params },
              running,
              held
            )
          : definition?.graph
            ? within(
                definition.graph,
                key,
                { inputs, params },
                [...running, definition.name],
                { at: key, graph: definition.graph }
              )
            : node.type === GRAPH_INPUT
              ? (outer?.inputs[portNameOf(node)] ?? null)
              : node.type === GRAPH_PROP
                ? outer
                  ? (outer.params[propNameOf(node)] ?? null)
                  : params.default
                : node.type === GRAPH_OUTPUT
                  ? (inputs.value ?? null)
                  : run(found!, key, inputs, params);
      if (found && !definition?.graph && !CORE.includes(node.type))
        given?.(key, found, value);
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
  const within = (
    body: Scope,
    at: string,
    outer: { inputs: Record<string, Json>; params: Record<string, Json> },
    running: string[],
    held?: { at: string; graph: Scope }
  ): Json => {
    const values = level(body, at, outer, running, held);
    const out = body.nodes.find((n) => n.type === GRAPH_OUTPUT);
    return out ? (values.get(out.name) ?? null) : null;
  };
  // A node gives the first output its definition names.
  const run = (
    type: NodeType,
    key: string,
    inputs: Record<string, Json>,
    params: Record<string, Json>
  ): Json => {
    // An input takes the type its definition declares: text is not a number.
    for (const port of type.inputs ?? []) {
      const value = inputs[port.name];
      if (port.type === 'number' && value != null && typeof value !== 'number')
        throw new Error(
          `${key} takes a number at ${port.name}, not ${JSON.stringify(value)}.`
        );
    }
    let given;
    try {
      given = type.impl?.(inputs, params);
    } catch (error) {
      throw new Error(
        `${key}: ${error instanceof Error ? error.message : String(error)}`
      );
    }
    if (!given || given instanceof Promise)
      throw new Error(`${typeId(type)} gives no value at once.`);
    return (given[type.outputs?.[0]?.name ?? 'value'] ?? null) as Json;
  };
  const fail = (name: string, ref: string): never => {
    throw new Error(`${name} refers to ${ref}, which is not there.`);
  };
  level(graph, '');
  return all;
}
