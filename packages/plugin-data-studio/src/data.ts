// Sample data. The studio makes no request: a real one would read these
// through the typed SDK behind the same four functions.

export type Row = Record<string, string | number>;
export type Column = { name: string; references?: string };
export type Table = { name: string; columns: Column[]; rows: Row[] };

const TABLES: Table[] = [
  {
    name: 'customers',
    columns: [
      { name: 'id' },
      { name: 'name' },
      { name: 'plan' },
      { name: 'city' },
    ],
    rows: [
      { id: 1, name: 'Ada Mills', plan: 'team', city: 'Austin' },
      { id: 2, name: 'Ben Ortiz', plan: 'free', city: 'Denver' },
      { id: 3, name: 'Cleo Park', plan: 'team', city: 'Austin' },
      { id: 4, name: 'Dev Rao', plan: 'scale', city: 'Boston' },
    ],
  },
  {
    name: 'products',
    columns: [{ name: 'id' }, { name: 'name' }, { name: 'price' }],
    rows: [
      { id: 10, name: 'Starter kit', price: 49 },
      { id: 11, name: 'Sensor', price: 19 },
      { id: 12, name: 'Hub', price: 129 },
    ],
  },
  {
    name: 'orders',
    columns: [
      { name: 'id' },
      { name: 'customer_id', references: 'customers' },
      { name: 'product_id', references: 'products' },
      { name: 'status' },
      { name: 'total' },
    ],
    rows: [
      { id: 1001, customer_id: 1, product_id: 10, status: 'paid', total: 49 },
      { id: 1002, customer_id: 1, product_id: 12, status: 'paid', total: 129 },
      {
        id: 1003,
        customer_id: 2,
        product_id: 11,
        status: 'pending',
        total: 38,
      },
      {
        id: 1004,
        customer_id: 3,
        product_id: 12,
        status: 'refunded',
        total: 129,
      },
      {
        id: 1005,
        customer_id: 4,
        product_id: 10,
        status: 'pending',
        total: 98,
      },
      { id: 1006, customer_id: 4, product_id: 11, status: 'paid', total: 57 },
    ],
  },
];

export const tableNames = () => TABLES.map((table) => table.name);
export const tableOf = (name: string) =>
  TABLES.find((table) => table.name === name);

// A table pane's resource id is the table plus its filter, "orders?status=paid",
// so the filter saves, undoes and addresses like the rest of the pane.
export type Query = { table: string; where: Record<string, string> };

export function parseQuery(id: string): Query {
  const [table, search = ''] = id.split('?');
  return { table, where: Object.fromEntries(new URLSearchParams(search)) };
}

export function formatQuery({ table, where }: Query): string {
  const search = new URLSearchParams(where).toString();
  return search ? `${table}?${search}` : table;
}

export function rowsOf({ table, where }: Query): Row[] {
  return (tableOf(table)?.rows ?? []).filter((row) =>
    Object.entries(where).every(
      ([column, value]) => String(row[column]) === value
    )
  );
}

export const rowOf = (table: string, id: string) =>
  tableOf(table)?.rows.find((row) => String(row.id) === id);

export function asText(columns: string[], rows: Row[]): string {
  const width = (column: string) =>
    Math.max(column.length, ...rows.map((row) => String(row[column]).length));
  const line = (cell: (column: string) => string) =>
    columns.map((column) => cell(column).padEnd(width(column))).join('  ');
  return [
    line((column) => column),
    ...rows.map((row) => line((column) => String(row[column]))),
  ].join('\n');
}
