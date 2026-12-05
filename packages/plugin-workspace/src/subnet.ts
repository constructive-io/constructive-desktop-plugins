import type { Graph, Node, NodeDefinition } from '@fbp/types';
import {
  defineSubnet as specDefineSubnet,
  definitionType as specDefinitionType,
  derivePropDefinitions as specPropDefinitions,
  findDefinition as specFindDefinition,
  instanceToSubnet as specInstanceToSubnet,
  type NodeLike,
  type ParamsLayout,
  type ParamsSchema,
  type PromoteOptions,
  type ScopeLike,
  paramsLayout as specParamsLayout,
  paramsSchema as specParamsSchema,
  promoteParam as specPromoteParam,
  unpromoteParam as specUnpromoteParam,
} from '@fbp/spec';

import type { Scope } from './model.ts';
import type { PropDefinition } from './props.ts';

// Subnets the FBP way, with the helpers of @fbp/spec. A subnet is a node that
// holds nodes and wires of its own. What it takes, gives and lets be set is
// not stored on it: it is read from the boundary nodes inside it, so there is
// one place to change.
//   graphInput   a value coming in        portName, dataType
//   graphOutput  a value going out        portName, dataType
//   graphProp    a parameter of the subnet (a promoted parameter)
//                propName, dataType, default, options, schema, required,
//                and how its field is shown: label, description, group,
//                order, row
// A node inside takes a promoted parameter by referring to its graphProp
// (./prop_rate). The value set from outside is an ordinary property of the
// subnet, named by propName and stored only when it is not the default.
export {
  derivePorts,
  GRAPH_INPUT,
  GRAPH_OUTPUT,
  GRAPH_PROP,
  type ParamsLayout,
  SUBNET,
} from '@fbp/spec';

// A subnet made into a type, the FBP way: `defineSubnet` keeps it once as a
// definition of the graph and leaves an instance, a node of type
// category:name; `instanceToSubnet` gives one instance its own copy back.
export const definitionType = specDefinitionType;
export const findDefinition = specFindDefinition as unknown as (
  graph: Pick<Graph, 'context' | 'definitions'>,
  node: Pick<Node, 'type' | 'context'>
) => NodeDefinition | undefined;
export const defineSubnet = specDefineSubnet as unknown as (
  graph: Graph,
  subnetPath: string,
  identity: Pick<NodeDefinition, 'context' | 'category' | 'name'>
) => Graph;
export const instanceToSubnet = specInstanceToSubnet as unknown as (
  graph: Graph,
  nodePath: string
) => Graph;

// A parameter, and how its field is shown in a parameter window. Fields of
// one group that share a row sit side by side.
export type ParamDefinition = PropDefinition & {
  label?: string;
  group?: string;
  order?: number;
  row?: string;
};

const named = (node: NodeLike, prop: string): string => {
  const value = node.props?.find((p) => p.name === prop)?.value;
  return typeof value === 'string' && value ? value : node.name;
};

// A boundary node goes by its own name until it is given one.
export const portNameOf = (node: NodeLike) => named(node, 'portName');
export const propNameOf = (node: NodeLike) => named(node, 'propName');

// The parameters of a subnet as Workspace reads them, in the order their
// fields are shown (by `order`, then as they come). A boundary node is edited
// like any node, so what is on it is only taken when it is what a definition
// can hold: options that were cleared are no options.
export const derivePropDefinitions = (scope: ScopeLike): ParamDefinition[] =>
  specPropDefinitions(scope)
    .map((from, index) => {
      const def: ParamDefinition = {
        name: from.name,
        type: typeof from.type === 'string' && from.type ? from.type : 'json',
      };
      if (from.default !== undefined) def.default = from.default;
      if (Array.isArray(from.options) && from.options.length)
        def.options = from.options.map(String);
      if (
        from.schema &&
        typeof from.schema === 'object' &&
        !Array.isArray(from.schema)
      )
        def.schema = from.schema;
      if (from.required === true) def.required = true;
      for (const key of ['label', 'description', 'group', 'row'] as const) {
        const value = from[key];
        if (typeof value === 'string' && value) def[key] = value;
      }
      if (typeof from.order === 'number') def.order = from.order;
      return { def, index };
    })
    .sort(
      (a, b) =>
        (a.def.order ?? Infinity) - (b.def.order ?? Infinity) ||
        a.index - b.index
    )
    .map(({ def }) => def);

// A reference written from where it stands (./prop_rate is the node beside
// this one) as the full path, so a subnet keeps working when it is renamed.
export const resolveRef = (ref: string, scope: string) =>
  ref.startsWith('./') ? `${scope === '/' ? '' : scope}/${ref.slice(2)}` : ref;

// The helpers of @fbp/spec, typed for Workspace: a level of a flow is a graph
// to them (its nodes are at /name), and a definition's options are read-only.
type Promote = Omit<PromoteOptions, 'definition'> & {
  definition?: ParamDefinition;
};
export const promoteParam = specPromoteParam as unknown as <S extends Scope>(
  scope: S,
  nodePath: string,
  propName: string,
  options?: Promote
) => S;
export const unpromoteParam = specUnpromoteParam as unknown as <
  S extends Scope,
>(
  scope: S,
  subnetPath: string,
  propName: string
) => S;
export const paramsSchema = specParamsSchema as (
  definitions: readonly ParamDefinition[]
) => ParamsSchema;
export const paramsLayout = specParamsLayout as (
  definitions: readonly ParamDefinition[]
) => ParamsLayout;
