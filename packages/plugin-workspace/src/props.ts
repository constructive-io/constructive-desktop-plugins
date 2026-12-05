import type { Edge, Node, PropDefinition } from '@fbp/types';

import { type Json, leaf, parentScope, WorkspaceError } from './model.ts';

// Properties the FBP way. A definition says what a node of a type can be set
// to (a type, a default, the options or the range allowed); the node stores
// only the values that differ from it. Every extension that keeps nodes reads
// and sets them through here, so they save, check and show the same way.
export type { PropDefinition };

const same = (a: Json, b: Json) => JSON.stringify(a) === JSON.stringify(b);

// The value of every defined property: what the node stores, else the default.
// A property can take its value from another node instead of holding one:
// { ref: '/graph/price' }. This is the path it names, or null for a value.
export function refOf(value: unknown): string | null {
  const ref = (value as { ref?: unknown } | null)?.ref;
  return typeof ref === 'string' ? ref : null;
}

// The value of each property: what the node stores, or the default. With
// `resolve`, a property that refers to another node takes that node's value.
export function propsOf(
  node: Node,
  definitions: PropDefinition[],
  resolve?: (path: string) => Json
): Record<string, Json> {
  return Object.fromEntries(
    definitions.map((def) => {
      const stored = node.props?.find((p) => p.name === def.name)?.value;
      const ref = refOf(stored);
      return [
        def.name,
        ref && resolve
          ? checkProp(def, resolve(ref))
          : ((stored ?? def.default ?? null) as Json),
      ];
    })
  );
}

// A property that refers to another node shows as @ and the path, as text.
export function paramsOf(node: Node, definitions: PropDefinition[]) {
  const values = propsOf(node, definitions);
  return definitions.map((def) => {
    const ref = refOf(values[def.name]);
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
      const ref = refOf(prop.value);
      return ref && parentScope(ref) === scope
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
    (low !== undefined && (checked as number) < low) ||
    (high !== undefined && (checked as number) > high)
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
    props: [...props, { name: def.name, type: def.type, value: checked }],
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
