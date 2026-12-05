import type { Node } from '@fbp/types';

import type { Json, Scope } from './model.ts';
import { type PropDefinition, refOf, withProp, withRef } from './props.ts';

// Subnets the FBP way. A subnet is a node that holds nodes and wires of its
// own. What it takes, gives and lets be set is not stored on it: it is read
// from the boundary nodes inside it, so there is one place to change.
//   graphInput   a value coming in        portName, dataType
//   graphOutput  a value going out        portName, dataType
//   graphProp    a parameter of the subnet (a promoted parameter)
//                propName, dataType, default, options, schema, required,
//                and how its field is shown: label, description, group,
//                order, row
// A node inside takes a promoted parameter by referring to its graphProp
// (./prop_rate). The value set from outside is an ordinary property of the
// subnet, named by propName and stored only when it is not the default.
//
// TEMPORARY STAND-IN: derivePorts, derivePropDefinitions, promoteParam,
// unpromoteParam, paramsSchema and paramsLayout are being added to @fbp/spec
// (constructive-io/fbp) under these same names. Once that package is
// published, import them from it and delete this copy.
export const SUBNET = 'subnet';
export const GRAPH_INPUT = 'graphInput';
export const GRAPH_OUTPUT = 'graphOutput';
export const GRAPH_PROP = 'graphProp';

// A parameter, and how its field is shown in a parameter window. Fields of
// one group that share a row sit side by side.
export type ParamDefinition = PropDefinition & {
  label?: string;
  group?: string;
  order?: number;
  row?: string;
};

export type Port = { name: string; type: string; node: string };

const stored = (node: Node, name: string) =>
  node.props?.find((p) => p.name === name)?.value as Json | undefined;

const text = (node: Node, name: string) => {
  const value = stored(node, name);
  return typeof value === 'string' && value ? value : undefined;
};

// A boundary node named input_a is port a until it is given a name.
const named = (node: Node, prop: string) =>
  text(node, prop) ?? node.name.replace(/^(input|output|prop)_/, '');

export const portNameOf = (node: Node) => named(node, 'portName');
export const propNameOf = (node: Node) => named(node, 'propName');

export function derivePorts(subnet: Node): { inputs: Port[]; outputs: Port[] } {
  const ports = (type: string) =>
    (subnet.nodes ?? [])
      .filter((node) => node.type === type)
      .map((node) => ({
        name: portNameOf(node),
        type: text(node, 'dataType') ?? 'json',
        node: node.name,
      }));
  return { inputs: ports(GRAPH_INPUT), outputs: ports(GRAPH_OUTPUT) };
}

// The parameters of a subnet, in the order their fields are shown: by
// `order`, then as they come.
export function derivePropDefinitions(subnet: Node): ParamDefinition[] {
  return (subnet.nodes ?? [])
    .filter((node) => node.type === GRAPH_PROP)
    .map((node, index) => {
      const order = stored(node, 'order');
      const options = stored(node, 'options');
      const schema = stored(node, 'schema');
      const def: ParamDefinition = {
        name: propNameOf(node),
        type: text(node, 'dataType') ?? 'json',
      };
      const fallback = stored(node, 'default');
      if (fallback !== undefined) def.default = fallback;
      if (Array.isArray(options) && options.length)
        def.options = options.map(String);
      if (schema && typeof schema === 'object' && !Array.isArray(schema))
        def.schema = schema;
      if (stored(node, 'required') === true) def.required = true;
      for (const key of ['label', 'description', 'group', 'row'] as const) {
        const value = text(node, key);
        if (value) def[key] = value;
      }
      if (typeof order === 'number') def.order = order;
      return { def, index };
    })
    .sort(
      (a, b) =>
        (a.def.order ?? Infinity) - (b.def.order ?? Infinity) ||
        a.index - b.index
    )
    .map(({ def }) => def);
}

// A reference written from where it stands (./prop_rate is the node beside
// this one) as the full path, so a subnet keeps working when it is renamed.
export const resolveRef = (ref: string, scope: string) =>
  ref.startsWith('./') ? `${scope === '/' ? '' : scope}/${ref.slice(2)}` : ref;

// Makes a parameter of a node inside a subnet a parameter of the subnet: adds
// the graphProp that describes it and points the node's parameter at it. The
// parameter keeps the value it had, as the default.
export function promoteParam(
  scope: Scope,
  node: string,
  def: ParamDefinition,
  as: Pick<ParamDefinition, 'label' | 'group' | 'row' | 'schema'> & {
    name?: string;
  } = {}
): Scope {
  const target = scope.nodes.find((n) => n.name === node);
  if (!target) throw new Error(`There is no node "${node}" to promote from.`);
  const name = as.name ?? def.name;
  const value = stored(target, def.name) ?? def.default;
  const schema = as.schema ?? def.schema;
  const values: Record<string, Json | undefined> = {
    propName: name,
    dataType: def.type,
    default: value,
    options: def.options && [...def.options],
    schema: schema && Object.keys(schema).length ? schema : undefined,
    required: def.required || undefined,
    label: as.label ?? def.label,
    description: def.description,
    group: as.group ?? def.group,
    row: as.row ?? def.row,
  };
  const boundary: Node = {
    name: `prop_${name}`,
    type: GRAPH_PROP,
    props: Object.entries(values)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => ({
        name: key,
        type: typeof value === 'string' ? 'string' : 'json',
        value,
      })),
  };
  return {
    edges: scope.edges,
    nodes: [
      ...scope.nodes.map((n) =>
        n === target ? withRef(n, def, `./${boundary.name}`) : n
      ),
      boundary,
    ],
  };
}

// Gives a node its own parameter back, set to `value`, and takes away the
// graphProp once nothing else refers to it.
export function unpromoteParam(
  scope: Scope,
  node: string,
  def: PropDefinition,
  value: Json
): Scope {
  const target = scope.nodes.find((n) => n.name === node);
  const ref = refOf(target?.props?.find((p) => p.name === def.name)?.value);
  if (!target || !ref?.startsWith('./'))
    throw new Error(`${node}.${def.name} is not a promoted parameter.`);
  const nodes = scope.nodes.map((n) =>
    n === target ? withProp(n, def, value) : n
  );
  // Another parameter may read it, or a wire may start at it.
  const used =
    nodes.some((n) => n.props?.some((p) => refOf(p.value) === ref)) ||
    scope.edges.some((e) => e.src.node === ref.slice(2));
  return {
    edges: scope.edges,
    nodes: used ? nodes : nodes.filter((n) => n.name !== ref.slice(2)),
  };
}

const KINDS = new Set(['number', 'integer', 'string', 'boolean']);

// The parameters as a JSON Schema, which is what a form is generated from.
// How each field is shown rides along under x-ui.
export function paramsSchema(
  definitions: readonly ParamDefinition[],
  title?: string
) {
  const properties = Object.fromEntries(
    definitions.map((def, order) => {
      const { minimum, maximum } = def.schema ?? {};
      const numeric = def.type === 'number' || def.type === 'integer';
      const ranged = numeric && minimum !== undefined && maximum !== undefined;
      const props = { group: def.group, row: def.row };
      return [
        def.name,
        {
          ...(KINDS.has(def.type) ? { type: def.type } : {}),
          title: def.label ?? def.name,
          ...(def.description ? { description: def.description } : {}),
          ...(def.default !== undefined ? { default: def.default } : {}),
          ...(def.options ? { enum: [...def.options] } : {}),
          ...(numeric && minimum !== undefined ? { minimum } : {}),
          ...(numeric && maximum !== undefined ? { maximum } : {}),
          ...(def.schema?.readOnly ? { readOnly: true } : {}),
          'x-ui': {
            label: def.label ?? def.name,
            order,
            // A number with both ends of its range is a slider.
            ...(ranged ? { widget: 'Slider' } : {}),
            ...(KINDS.has(def.type) ? {} : { widget: 'JsonEditor' }),
            props: JSON.parse(JSON.stringify(props)) as Record<string, string>,
          },
        },
      ];
    })
  );
  return {
    ...(title ? { title } : {}),
    type: 'object' as const,
    required: definitions.filter((def) => def.required).map((def) => def.name),
    properties,
  };
}

export type ParamsLayout = { sections: { title?: string; rows: string[][] }[] };

// Where each field goes: sections in the order their groups first appear,
// the ungrouped ones first, and in a section one row per field unless fields
// share a row.
export function paramsLayout(
  definitions: readonly ParamDefinition[]
): ParamsLayout {
  const sections: (ParamsLayout['sections'][number] & {
    keys: (string | undefined)[];
  })[] = [];
  const ungrouped = definitions.filter((def) => !def.group);
  for (const def of [...ungrouped, ...definitions.filter((def) => def.group)]) {
    let section = sections.find((s) => s.title === def.group);
    if (!section) {
      section = { rows: [], keys: [] };
      if (def.group) section.title = def.group;
      sections.push(section);
    }
    const at = def.row ? section.keys.indexOf(def.row) : -1;
    if (at >= 0) section.rows[at].push(def.name);
    else {
      section.rows.push([def.name]);
      section.keys.push(def.row);
    }
  }
  return { sections: sections.map(({ keys: _, ...section }) => section) };
}
