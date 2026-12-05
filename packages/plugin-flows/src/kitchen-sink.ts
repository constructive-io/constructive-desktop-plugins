import { GRAPH_INPUT, GRAPH_OUTPUT, GRAPH_PROP, SUBNET } from '@fbp/spec';
import type { Edge, Graph, Node } from '@fbp/spec';

/** Places nodes in columns, and takes each wire as `node.port`. */
function flow(columns: Omit<Node, 'meta'>[][], wires: [from: string, to: string][]) {
  const end = (text: string) => {
    const dot = text.lastIndexOf('.');
    return { node: text.slice(0, dot), port: text.slice(dot + 1) };
  };
  return {
    nodes: columns.flatMap((column, x) =>
      column.map((node, y): Node => ({ ...node, meta: { x: x * 320, y: y * 240 } })),
    ),
    edges: wires.map(([src, dst]): Edge => ({ src: end(src), dst: end(dst) })),
  };
}

function step(name: string, type: string, values: Record<string, unknown> = {}): Omit<Node, 'meta'> {
  return {
    name,
    type,
    props: Object.entries(values).map(([name, value]) => ({
      name,
      type: value === null || typeof value === 'object' ? 'json' : typeof value,
      value,
    })),
  };
}

const input = (name: string, values: Record<string, unknown> = {}) =>
  step(name, GRAPH_INPUT, { portName: name, ...values });
const output = (name: string) => step(name, GRAPH_OUTPUT, { portName: name });

const addTax: Omit<Node, 'meta'> = {
  name: 'add tax',
  type: SUBNET,
  ...flow(
    [[input('net')], [step('with tax', 'math:multiply', { b: 1.08 })], [output('gross')]],
    [['net.value', 'with tax.a'], ['with tax.product', 'gross.value']],
  ),
};

const price: Omit<Node, 'meta'> = {
  name: 'price',
  type: SUBNET,
  ...flow(
    [
      [input('count')],
      [step('subtotal', 'math:multiply', { b: 120 })],
      [step('discount', 'math:subtract', { b: 15 })],
      [addTax],
      [output('total')],
    ],
    [
      ['count.value', 'subtotal.a'],
      ['subtotal.product', 'discount.a'],
      ['discount.difference', 'add tax.net'],
      ['add tax.gross', 'total.value'],
    ],
  ),
};

/** Uses each kind of step, input and wire in one flow. */
export const kitchenSink: Graph = {
  name: 'Kitchen sink',
  ...flow(
    [
      [
        input('orders', {
          value: [
            { id: 'A-1', customer: 'Nguyễn Thị Minh Khai', total: 480, items: ['lamp', 'desk'] },
            { id: 'A-2', customer: 'Wolfeschlegelsteinhausenbergerdorff', total: 75, items: ['chair'] },
            { id: 'A-3', customer: '山田 太郎', total: 12, items: [] },
            { id: 'A-4', customer: 'O', total: 1250.5, items: ['sofa', 'rug', 'shelf', 'mirror'] },
          ],
        }),
        input('minimum', { valueType: 'number', value: 50 }),
      ],
      [
        step('big orders', 'flow:filter', { operator: 'gte', path: 'total' }),
        step('policy', 'document:parse', {
          data: 'UmV0dXJucyBhcmUgZnJlZSBmb3IgMzAgZGF5cy4gS2VlcCB0aGUgYm94LiBXZSBwYXkgZm9yIHRoZSBwb3N0Lg==',
          mime_type: 'text/plain',
          format: 'markdown',
          ocr: false,
          max_pages: 2,
        }),
      ],
      [
        step('each order', 'flow:for_each', { key: 'id', max_shards: 8 }),
        step('first order', 'json:select', { path: '0' }),
        step('busy day', 'flow:branch', { operator: 'gt', expected: 2 }),
        step('parts', 'text:chunk', { size: 32, overlap: 0, strategy: 'fixed' }),
      ],
      [
        price,
        step('customer', 'json:split', { keys: ['id', 'customer'] }),
        step('either way', 'flow:merge'),
        step('one text', 'text:join', { separator: ' / ' }),
        step('currency', GRAPH_PROP, { propName: 'currency', value: 'USD' }),
      ],
      [
        step('total as text', 'flow:coerce', { type: 'string' }),
        step('tagged customer', 'json:merge', { b: { segment: 'returning', tags: ['vip', 'newsletter'] } }),
        step('headline for the whole team and everyone who reads the weekly report', 'string:template', {
          template: 'Weekly report: {{count}} big orders',
        }),
        step('image', 'image:ref', { registry: 'ghcr.io', repository: 'acme/report', tag: 'latest' }),
        step('greeting', 'greeting:greet', { name: 'Mai' }),
        step('context', 'ctx:request'),
      ],
      [
        step('send report', 'email:send', {
          to: 'mai@example.com',
          html: '<h1>Weekly report</h1>\n<p>The numbers are in the attached summary.</p>',
        }),
        step('report', 'json:object'),
      ],
      [output('summary'), output('headline'), output('receipt')],
    ],
    [
      ['orders.value', 'big orders.items'],
      ['minimum.value', 'big orders.expected'],
      ['big orders.items', 'each order.items'],
      ['big orders.items', 'first order.obj'],
      ['big orders.kept_count', 'busy day.value'],
      ['big orders.kept_count', 'price.count'],
      ['policy.text', 'parts.text'],
      ['parts.chunks', 'one text.chunks'],
      ['first order.value', 'customer.obj'],
      ['customer.selected', 'tagged customer.a'],
      ['busy day.true', 'either way.a'],
      ['busy day.false', 'either way.b'],
      ['either way.value', 'headline for the whole team and everyone who reads the weekly report.count'],
      ['price.total', 'total as text.value'],
      ['greeting.greeting', 'report.greeting'],
      ['currency.value', 'report.currency'],
      ['each order.shards', 'report.orders'],
      ['each order.total', 'report.order_count'],
      ['total as text.value', 'report.total'],
      ['tagged customer.value', 'report.best_customer'],
      ['one text.text', 'report.policy'],
      ['image.ref', 'report.image'],
      ['context.actorId', 'report.requested_by'],
      ['headline for the whole team and everyone who reads the weekly report.value', 'send report.subject'],
      ['one text.text', 'send report.text'],
      ['report.value', 'summary.value'],
      ['send report.result', 'receipt.value'],
      ['headline for the whole team and everyone who reads the weekly report.value', 'headline.value'],
    ],
  ),
};
