import type { Node, PropDefinition } from '@fbp/types';

import { type Json, WorkspaceError } from './model.ts';

// Properties the FBP way. A definition says what a node of a type can be set
// to (a type, a default, the options or the range allowed); the node stores
// only the values that differ from it. Every extension that keeps nodes reads
// and sets them through here, so they save, check and show the same way.
export type { PropDefinition };

const same = (a: Json, b: Json) => JSON.stringify(a) === JSON.stringify(b);

// The value of every defined property: what the node stores, else the default.
export function propsOf(
  node: Node,
  definitions: PropDefinition[]
): Record<string, Json> {
  return Object.fromEntries(
    definitions.map((def) => {
      const stored = node.props?.find((p) => p.name === def.name)?.value;
      return [def.name, (stored ?? def.default ?? null) as Json];
    })
  );
}

// The same values, as the selection offers them to other panes.
export function paramsOf(node: Node, definitions: PropDefinition[]) {
  const values = propsOf(node, definitions);
  return definitions.map((def) => ({
    name: def.name,
    value: values[def.name],
    options: def.options,
  }));
}

// The value as the definition allows it, or a refusal that says why. A typed
// line gives 4 for a number and "4" for text, whichever the property is.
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
