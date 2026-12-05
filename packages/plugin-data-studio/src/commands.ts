import {
  allPanes,
  type CommandSpec,
  insertPane,
  type Layout,
  nodeAt,
  parentScope,
  type ResourceRef,
  setContext,
  WorkspaceError,
  type WorkspaceState,
} from '@constructive-desktop/plugin-workspace/kit';

import {
  asText,
  formatQuery,
  parseQuery,
  rowOf,
  tableNames,
  tableOf,
} from './data.ts';

export const KINDS = {
  tables: 'data.tables',
  table: 'data.table',
  record: 'data.record',
  schema: 'data.schema',
};

const table = {
  type: 'string',
  enum: tableNames(),
  description: 'A table.',
} as const;
const SIDES = ['left', 'right', 'up', 'down'];

// The panes of one kind in the group on screen.
const visible = (state: WorkspaceState, kind: string) =>
  allPanes(state.graph).filter(
    (pane) =>
      pane.kind === kind && parentScope(pane.address) === state.view.scope
  );

const keepFocus = (state: WorkspaceState, next: WorkspaceState) =>
  state.view.focus && nodeAt(next.graph, state.view.focus)
    ? { ...next, view: { ...next.view, focus: state.view.focus } }
    : next;

// A detail pane follows the selection: the one on screen is pointed at the
// new resource, and only the first use adds a pane.
function show(
  state: WorkspaceState,
  kind: string,
  resource: ResourceRef,
  side: string,
  name: string
): WorkspaceState {
  const [open] = visible(state, kind);
  return keepFocus(
    state,
    open
      ? setContext(state, open.address, { resource })
      : insertPane(state, null, side as 'down', {
          kind,
          name,
          context: { resource },
        })
  );
}

function focusedTable(state: WorkspaceState, target?: string) {
  const address = target ?? state.view.focus;
  const pane = allPanes(state.graph).find((p) => p.address === address);
  if (pane?.kind !== KINDS.table || !pane.context.resource)
    throw new WorkspaceError(
      'invalid_args',
      `${address ?? 'Nothing focused'} is not a pane showing a table.`
    );
  return pane;
}

function checkColumns(name: string, columns: string[]) {
  const unknown = columns.find(
    (column) => !tableOf(name).columns.some((c) => c.name === column)
  );
  if (unknown !== undefined)
    throw new WorkspaceError(
      'invalid_args',
      `${name} has no column "${unknown}".`
    );
}

const target = {
  type: 'string',
  format: 'address',
  description: 'A table pane. Default: the focused pane.',
} as const;

export const dataCommands: CommandSpec[] = [
  {
    name: 'data.tables',
    aliases: ['tables'],
    summary: 'List the tables.',
    mutates: false,
    args: { properties: {} },
    run: (state) => ({
      state,
      output: tableNames()
        .map((name) => `${name}  ${tableOf(name).rows.length} rows`)
        .join('\n'),
    }),
  },
  {
    name: 'data.open',
    aliases: ['table'],
    summary:
      'Open a table in a pane, for example "table orders --where status=paid".',
    positional: ['table'],
    mutates: true,
    args: {
      required: ['table'],
      properties: {
        table,
        where: { type: 'string', description: 'A filter, column=value.' },
        side: { type: 'string', enum: SIDES, description: 'Default: right.' },
        name: { type: 'string', description: 'Name of the pane.' },
      },
    },
    run: (state, args) => {
      const where = args.where
        ? Object.fromEntries(new URLSearchParams(args.where))
        : {};
      checkColumns(args.table, Object.keys(where));
      const id = formatQuery({ table: args.table, where });
      // A named pane is always a new one; otherwise the open one is reused.
      const open =
        !args.name &&
        visible(state, KINDS.table).find(
          (pane) => pane.context.resource?.id === id
        );
      if (open)
        return { ...state, view: { ...state.view, focus: open.address } };
      return insertPane(state, null, args.side ?? 'right', {
        kind: KINDS.table,
        name: args.name ?? args.table,
        context: { resource: { kind: 'table', id } },
      });
    },
  },
  {
    name: 'data.where',
    aliases: ['where'],
    summary: 'Filter a table pane, for example "where status paid".',
    positional: ['column', 'value'],
    mutates: true,
    args: {
      required: ['column', 'value'],
      properties: {
        column: { type: 'string' },
        value: { type: 'json' },
        target,
      },
    },
    run: (state, args) => {
      const pane = focusedTable(state, args.target);
      const query = parseQuery(pane.context.resource.id);
      checkColumns(query.table, [args.column]);
      const where = { ...query.where, [args.column]: String(args.value) };
      return setContext(state, pane.address, {
        resource: { kind: 'table', id: formatQuery({ ...query, where }) },
      });
    },
  },
  {
    name: 'data.unfilter',
    aliases: ['unfilter'],
    summary: 'Show every row of a table pane again.',
    mutates: true,
    args: { properties: { target } },
    run: (state, args) => {
      const pane = focusedTable(state, args.target);
      const { table: name } = parseQuery(pane.context.resource.id);
      return setContext(state, pane.address, {
        resource: { kind: 'table', id: name },
      });
    },
  },
  {
    name: 'data.row',
    aliases: ['row'],
    summary: 'Show one row in the record pane, for example "row orders 1002".',
    positional: ['table', 'id'],
    mutates: true,
    args: {
      required: ['table', 'id'],
      properties: {
        table,
        id: { type: 'json' },
        side: { type: 'string', enum: SIDES, description: 'Default: down.' },
      },
    },
    run: (state, args) => {
      if (!rowOf(args.table, String(args.id)))
        throw new WorkspaceError(
          'not_found',
          `${args.table} has no row ${args.id}.`
        );
      return show(
        state,
        KINDS.record,
        { kind: 'row', id: `${args.table}/${args.id}` },
        args.side ?? 'down',
        'record'
      );
    },
  },
  {
    name: 'data.describe',
    aliases: ['describe'],
    summary: 'Show the columns of a table in the schema pane.',
    positional: ['table'],
    mutates: true,
    args: {
      required: ['table'],
      properties: {
        table,
        side: { type: 'string', enum: SIDES, description: 'Default: right.' },
      },
    },
    run: (state, args) =>
      show(
        state,
        KINDS.schema,
        { kind: 'schema', id: args.table },
        args.side ?? 'right',
        'schema'
      ),
  },
  {
    name: 'data.select',
    aliases: ['select'],
    summary: 'Print the rows of a table, for example "select orders".',
    positional: ['table'],
    mutates: false,
    args: { required: ['table'], properties: { table } },
    run: (state, args) => {
      const { columns, rows } = tableOf(args.table);
      return {
        state,
        output: asText(
          columns.map((column) => column.name),
          rows
        ),
      };
    },
  },
];

// Layouts are scripts, and they mix this plugin's panes with the built-in
// ones: the studio keeps a terminal and the schema file beside the data.
export const dataLayouts: Record<string, Layout> = {
  studio: {
    summary:
      'Tables, orders with a record below, the schema, and the schema file with a terminal.',
    script: [
      'insert right data.tables --name tables',
      'table orders',
      'row orders 1002',
      'describe orders',
      'focus /schema',
      'split column editor --resource file:/workspace/packages/db/schema.sql --cwd /workspace/packages/db --name schema-sql',
      'focus /record',
      'split row terminal --cwd /workspace/packages/db --name sql',
      'set sizes 1,3 --target /split1',
      'focus /orders',
    ],
  },
  compare: {
    summary: 'The same table twice with different filters, and customers.',
    script: [
      'table orders --where status=paid --name paid',
      'table orders --where status=pending --name pending',
      'focus /paid',
      'split column data.table --resource table:customers --name customers',
      'focus /paid',
    ],
  },
};
