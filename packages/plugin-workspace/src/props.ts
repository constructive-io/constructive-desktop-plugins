import { plainValue, storedValue } from '@fbp/spec';
import type { Edge, Node, PropDef as Definition } from '@fbp/spec';

import { type Json, leaf, parentScope, WorkspaceError } from './model.ts';

// Properties the FBP way. A definition says what a node of a type can be set
// to (a type, a default, the options or the range allowed); the node stores
// only the values that differ from it. Every extension that keeps nodes reads
// and sets them through here, so they save, check and show the same way.
// The options may be a fixed list, so their values can be known as types.
export type PropDefinition = Omit<Definition, 'options'> & {
  options?: readonly string[];
};

// Definitions written once, with the type of each value known from them:
// `propsOf(node, defineProps([{ name: 'size', type: 'number' }])).size` is a
// number. Definitions that are only known as a list give Json values.
export const defineProps = <const D extends readonly PropDefinition[]>(
  definitions: D
): D => definitions;

type Kinds = {
  number: number;
  integer: number;
  string: string;
  boolean: boolean;
};

type ValueOf<P> = P extends { options: readonly (infer O)[] }
  ? O
  : P extends { type: infer T extends keyof Kinds }
    ? Kinds[T]
    : Json;

export type PropsOf<D extends readonly PropDefinition[]> =
  string extends D[number]['name']
    ? Record<string, Json>
    : { [P in D[number] as P['name']]: ValueOf<P> };

const same = (a: Json, b: Json) => JSON.stringify(a) === JSON.stringify(b);

// The value of every defined property: what the node stores, else the default.
// A property can take its value from another node instead of holding one:
// { ref: '/graph/price' }. This is the path it names, or null for a value.
export function refOf(value: unknown): string | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return null;
  const ref = (value as { ref?: unknown }).ref;
  // As `isRef` of @fbp/spec: an object holding more than `ref` is a value.
  return typeof ref === 'string' && Object.keys(value).length === 1
    ? ref
    : null;
}

// What a node stores for a property, as it is saved: a value, a reference
// ({ ref }) or a value kept apart from those ({ literal }).
export const storedOf = (node: Node, name: string): unknown =>
  node.props?.find((p) => p.name === name)?.value;

// The value of each property: what the node stores, or the default. With
// `resolve`, a property that refers to another node takes that node's value;
// without, it is null here and `storedOf` tells where it comes from.
export function propsOf<const D extends readonly PropDefinition[]>(
  node: Node,
  definitions: D,
  resolve?: (path: string) => Json
): PropsOf<D> {
  return Object.fromEntries(
    definitions.map((def) => {
      const stored = storedOf(node, def.name);
      const ref = refOf(stored);
      return [
        def.name,
        ref
          ? resolve
            ? checkProp(def, resolve(ref))
            : null
          : ((plainValue(stored) ?? def.default ?? null) as Json),
      ];
    })
  ) as PropsOf<D>;
}

// A property that refers to another node shows as @ and the path, as text.
export function paramsOf(node: Node, definitions: readonly PropDefinition[]) {
  const values: Record<string, Json> = propsOf(node, definitions);
  return definitions.map((def) => {
    const ref = refOf(storedOf(node, def.name));
    return ref
      ? { name: def.name, value: `@${ref}` }
      : { name: def.name, value: values[def.name], options: def.options };
  });
}

// The wires a scope does not store: one from each node a property refers to,
// into that property. They are worked out from the nodes whenever needed.
export function linksOf(nodes: Node[], scope: string): Edge[] {
  return nodes.flatMap((node) =>
    (node.props ?? []).flatMap((prop) => {
      const written = refOf(prop.value);
      // ./price is the node beside this one.
      const ref = written?.startsWith('./')
        ? `${scope === '/' ? '' : scope}/${written.slice(2)}`
        : written;
      // A reference to a value of a node (/workspace.focus) is not a wire.
      return ref && !leaf(ref).includes('.') && parentScope(ref) === scope
        ? [
            {
              src: { node: leaf(ref), port: 'out' },
              dst: { node: node.name, port: prop.name },
            },
          ]
        : [];
    })
  );
}

export function checkProp(def: PropDefinition, value: Json): Json {
  const fail = (message: string): never => {
    throw new WorkspaceError('invalid_args', `${def.name} must be ${message}.`);
  };
  const numeric = def.type === 'number' || def.type === 'integer';
  const text = def.type === 'string' && typeof value === 'number';
  const checked =
    numeric && typeof value === 'string' && value.trim()
      ? Number(value)
      : text
        ? String(value)
        : def.type === 'boolean' && (value === 'true' || value === 'false')
          ? value === 'true'
          : value;
  if (numeric && !(typeof checked === 'number' && Number.isFinite(checked)))
    fail('a number');
  if (def.type === 'string' && typeof checked !== 'string') fail('text');
  if (def.type === 'boolean' && typeof checked !== 'boolean')
    fail('true or false');
  if (def.options && !def.options.includes(checked as string))
    fail(`one of ${def.options.join(', ')}`);
  const { minimum: low, maximum: high } = def.schema ?? {};
  const whole = def.type === 'integer';
  if (
    (whole && !Number.isInteger(checked)) ||
    (typeof low === 'number' && (checked as number) < low) ||
    (typeof high === 'number' && (checked as number) > high)
  )
    fail(
      low === undefined || high === undefined
        ? 'a whole number'
        : `a ${whole ? 'whole ' : ''}number from ${low} to ${high}`
    );
  return checked;
}

// The node with one property set. A value equal to the default is not stored.
export function withProp(node: Node, def: PropDefinition, value: Json): Node {
  const checked = checkProp(def, value);
  const props = (node.props ?? []).filter((p) => p.name !== def.name);
  if (def.default !== undefined && same(checked, def.default))
    return { ...node, props };
  return {
    ...node,
    props: [
      ...props,
      { name: def.name, type: def.type, value: storedValue(checked) },
    ],
  };
}

// Makes one property take its value from the node at `path`.
export function withRef(node: Node, def: PropDefinition, path: string): Node {
  const props = (node.props ?? []).filter((p) => p.name !== def.name);
  return {
    ...node,
    props: [...props, { name: def.name, type: def.type, value: { ref: path } }],
  };
}
