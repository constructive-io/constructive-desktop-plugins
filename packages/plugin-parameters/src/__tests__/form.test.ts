import type { ParamDefinition } from '@constructive-desktop/plugin-workspace/kit';
import type { UINode } from 'blocks-schema';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { paramsDocument } from '../form.ts';

// The parameter window of the "pricing" subnet from the flow graph showcase.
const PRICING: ParamDefinition[] = [
  {
    name: 'rate',
    type: 'number',
    default: 0.2,
    schema: { minimum: 0, maximum: 1 },
    label: 'Tax rate',
    group: 'Tax',
  },
  {
    name: 'currency',
    type: 'string',
    default: '$',
    label: 'Currency',
    group: 'Display',
    row: 'money',
  },
  {
    name: 'decimals',
    type: 'integer',
    default: 2,
    schema: { minimum: 0, maximum: 100 },
    label: 'Decimals',
    group: 'Display',
    row: 'money',
  },
  { name: 'op', type: 'string', options: ['add', 'multiply'] },
  { name: 'rounded', type: 'boolean', default: true },
];

// The window as an outline: one line per section, row and field.
const outline = (node: UINode, depth = 0): string[] => {
  const props = node.props ?? {};
  const what =
    node.type === 'Section'
      ? `Section ${props.title ?? '-'}`
      : node.type === 'Grid'
        ? `Row of ${props.columns}`
        : `${node.type} ${props.name} "${props.label}"`;
  const skip = node.type === 'GridColumn' || node.type === 'Form';
  return [
    ...(skip ? [] : [`${'  '.repeat(depth)}${what}`]),
    ...(node.children ?? []).flatMap((child) =>
      outline(child, skip ? depth : depth + 1)
    ),
  ];
};

const form = (definitions: ParamDefinition[]) =>
  paramsDocument('pricing', definitions).page.children?.[0] as UINode;

test('a parameter window is generated from the definitions of its parameters', () => {
  assert.deepEqual(outline(form(PRICING)), [
    'Section Tax',
    // A number with a range is a slider.
    '  Slider rate "Tax rate"',
    'Section Display',
    // Two parameters with the same row are side by side.
    '  Row of 2',
    '    Input currency "Currency"',
    '    Slider decimals "Decimals"',
    // A section is where its first parameter is; these have no group.
    'Section -',
    '  Select op "op"',
    '  Switch rounded "rounded"',
  ]);
});

test('a field carries the range, options and default of its parameter', () => {
  const fields = new Map<string, UINode>();
  const walk = (node: UINode) => {
    if (node.props?.name) fields.set(String(node.props.name), node);
    node.children?.forEach(walk);
  };
  walk(form(PRICING));
  assert.deepEqual(fields.get('rate')?.props?.constraints, {
    minValue: 0,
    maxValue: 1,
  });
  assert.equal(fields.get('rate')?.props?.defaultValue, 0.2);
  assert.deepEqual(
    (fields.get('op')?.props?.options as { value: string }[]).map(
      (o) => o.value
    ),
    ['add', 'multiply']
  );
});

test('fields that share a row sit together, in the order they are given', () => {
  const person: ParamDefinition[] = [
    { name: 'first', type: 'string', row: 'name' },
    { name: 'last', type: 'string', row: 'name' },
    { name: 'age', type: 'integer' },
  ];
  assert.deepEqual(outline(form(person)), [
    'Section -',
    '  Row of 2',
    '    Input first "first"',
    '    Input last "last"',
    '  NumberInput age "age"',
  ]);
});
