import type {
  PaneDefinition,
  PaneProps,
} from '@constructive-desktop/plugin-workspace/kit';
import { Columns3, Database, Rows3, Table2 } from 'lucide-react';
import {
  EmptyState,
  KeyValueList,
  Panel,
  TableSurface,
  ToneBadge,
  tableHeadClass,
  tableRowClass,
} from '@constructive-io/ui/workspace-kit';

import { KINDS } from './commands.ts';
import {
  asText,
  parseQuery,
  rowOf,
  rowsOf,
  tableNames,
  tableOf,
} from './data.ts';

const LINK = 'text-primary underline-offset-2 hover:underline';

// Every click is a command typed for the user, sent from this pane.
const runFrom =
  ({ store, pane }: PaneProps) =>
  (line: string) =>
    store.runLine(line, { focus: pane.address, source: 'click' });

function Tables(props: PaneProps) {
  const run = runFrom(props);
  return (
    <div className="min-h-0 flex-1 overflow-auto p-3 text-[13px]">
      <p className="mb-3 px-2 text-xs font-medium text-muted-foreground">
        Sample database
      </p>
      {tableNames().map((name) => (
        <div
          key={name}
          className="mb-1 flex flex-wrap items-center gap-2 rounded-lg px-2 py-2.5 transition-colors hover:bg-muted"
        >
          <button
            type="button"
            className="flex flex-1 items-center gap-2 text-left font-medium"
            onClick={() => run(`table ${name}`)}
          >
            <Table2 className="size-4 text-muted-foreground" />
            {name}
            <span className="ml-auto rounded-md bg-muted px-1.5 text-xs tabular-nums text-muted-foreground">
              {tableOf(name).rows.length}
            </span>
          </button>
          <button
            type="button"
            className={LINK}
            onClick={() => run(`describe ${name}`)}
          >
            columns
          </button>
        </div>
      ))}
    </div>
  );
}

function Table(props: PaneProps) {
  const run = runFrom(props);
  const query = parseQuery(props.pane.context.resource?.id ?? '');
  const table = tableOf(query.table);
  if (!table)
    return (
      <EmptyState
        icon={Table2}
        title="Table not found"
        description={`Choose a table from the list to replace “${query.table}”.`}
      />
    );
  const rows = rowsOf(query);
  const filters = Object.entries(query.where);
  return (
    <div className="flex min-h-0 flex-1 flex-col text-[13px]">
      <div className="flex shrink-0 items-center justify-between gap-2 px-4 py-3">
        <span className="font-medium">{table.name}</span>
        <ToneBadge tone="neutral">{rows.length} rows</ToneBadge>
      </div>
      {filters.length > 0 && (
        <div className="flex shrink-0 items-center gap-1.5 border-b border-border px-2 py-1">
          {filters.map(([column, value]) => (
            <span
              key={column}
              className="rounded-md bg-primary/10 px-2 py-1 text-primary"
            >
              {column} = {value}
            </span>
          ))}
          <button
            type="button"
            className={LINK}
            onClick={() => run('unfilter')}
          >
            show all
          </button>
        </div>
      )}
      <div className="min-h-0 flex-1 px-3 pb-3">
        <TableSurface minWidth="28rem" className="h-full [&>div>div]:h-full [&>div>div]:overflow-auto">
          <thead className={`${tableHeadClass} sticky top-0 z-10 bg-muted`}>
            <tr>
              {table.columns.map((column) => (
                <th key={column.name} scope="col">
                  {column.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.id}
                className={`${tableRowClass} cursor-pointer hover:bg-muted/50`}
                onClick={() => run(`row ${table.name} ${row.id}`)}
              >
                {table.columns.map((column) => (
                  <td key={column.name}>
                    {column.name === 'id' ? (
                      <button
                        type="button"
                        title="Show this row in the record pane"
                        className="hover:underline"
                      >
                        {String(row.id)}
                      </button>
                    ) : column.references ? (
                      String(row[column.name])
                    ) : (
                      <button
                        type="button"
                        title={`Only rows where ${column.name} is ${row[column.name]}`}
                        className="hover:underline"
                        onClick={(event) => {
                          event.stopPropagation();
                          run(`where ${column.name} "${row[column.name]}"`);
                        }}
                      >
                        {String(row[column.name])}
                      </button>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </TableSurface>
        {rows.length === 0 && (
          <EmptyState
            icon={Rows3}
            title="No matching rows"
            description="Clear your filters to see all records."
            action={
              <button
                type="button"
                className={LINK}
                onClick={() => run('unfilter')}
              >
                Clear filters
              </button>
            }
          />
        )}
      </div>
    </div>
  );
}

function Record(props: PaneProps) {
  const run = runFrom(props);
  const [name, id] = (props.pane.context.resource?.id ?? '').split('/');
  const table = tableOf(name);
  const row = rowOf(name, id);
  if (!row)
    return (
      <EmptyState
        icon={Rows3}
        title="Select a record"
        description="Choose a row in the table to see its details and related records."
      />
    );
  return (
    <div className="min-h-0 flex-1 overflow-auto p-3">
      <Panel title={`${table.name} · ${id}`} description="Record details">
        <KeyValueList
          items={table.columns.map((column) => ({
            key: column.name,
            label: column.name,
            value: column.references ? (
              <button
                type="button"
                className={LINK}
                title={`Open this row of ${column.references}`}
                onClick={() =>
                  run(`row ${column.references} ${row[column.name]}`)
                }
              >
                {column.references} {String(row[column.name])}
              </button>
            ) : (
              String(row[column.name])
            ),
          }))}
        />
      </Panel>
    </div>
  );
}

function Schema(props: PaneProps) {
  const run = runFrom(props);
  const table = tableOf(props.pane.context.resource?.id ?? '');
  if (!table)
    return (
      <EmptyState
        icon={Columns3}
        title="Explore a table’s columns"
        description="Choose columns beside a table to see its structure and relationships."
      />
    );
  return (
    <div className="min-h-0 flex-1 overflow-auto p-3 text-[13px]">
      <Panel title={table.name} description={`${table.columns.length} columns`}>
        {table.columns.map((column) => (
          <div
            key={column.name}
            className="flex flex-wrap justify-between gap-2 border-b border-dashed border-border py-2.5 last:border-0"
          >
            <span className="font-mono">{column.name}</span>
            {column.references && (
              <button
                type="button"
                className={LINK}
                onClick={() => run(`describe ${column.references}`)}
              >
                references {column.references}
              </button>
            )}
          </div>
        ))}
      </Panel>
    </div>
  );
}

const names = (table: string) =>
  tableOf(table)?.columns.map((column) => column.name) ?? [];

export const dataPanes: Record<string, PaneDefinition> = {
  [KINDS.tables]: {
    title: 'Tables',
    icon: Database,
    Visual: Tables,
    text: () => tableNames().join('\n'),
  },
  [KINDS.table]: {
    title: 'Table',
    icon: Table2,
    Visual: Table,
    text: ({ pane }) => {
      const query = parseQuery(pane.context.resource?.id ?? '');
      return asText(names(query.table), rowsOf(query));
    },
  },
  [KINDS.record]: {
    title: 'Record',
    icon: Rows3,
    Visual: Record,
    text: ({ pane }) => {
      const [name, id] = (pane.context.resource?.id ?? '').split('/');
      const row = rowOf(name, id);
      return row
        ? names(name)
            .map((column) => `${column}: ${row[column]}`)
            .join('\n')
        : '';
    },
  },
  [KINDS.schema]: {
    title: 'Schema',
    icon: Columns3,
    Visual: Schema,
    text: ({ pane }) =>
      (tableOf(pane.context.resource?.id ?? '')?.columns ?? [])
        .map((column) =>
          column.references
            ? `${column.name} -> ${column.references}`
            : column.name
        )
        .join('\n'),
  },
};
