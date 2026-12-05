import type {
  PaneDefinition,
  PaneProps,
} from '@constructive-desktop/plugin-workspace/kit';
import { Columns3, Database, Rows3, Table2 } from 'lucide-react';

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
const EMPTY = 'p-3 text-xs text-muted-foreground';

// Every click is a command typed for the user, sent from this pane.
const runFrom =
  ({ store, pane }: PaneProps) =>
  (line: string) =>
    store.runLine(line, { focus: pane.address, source: 'click' });

function Tables(props: PaneProps) {
  const run = runFrom(props);
  return (
    <div className="min-h-0 flex-1 overflow-auto p-1.5 text-xs">
      {tableNames().map((name) => (
        <div
          key={name}
          className="flex items-center gap-1.5 rounded px-1.5 py-1 hover:bg-muted"
        >
          <button
            type="button"
            className="flex flex-1 items-center gap-1.5 text-left"
            onClick={() => run(`table ${name}`)}
          >
            <Table2 className="size-3 text-muted-foreground" />
            {name}
            <span className="text-muted-foreground">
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
  if (!table) return <p className={EMPTY}>No table "{query.table}".</p>;
  const rows = rowsOf(query);
  const filters = Object.entries(query.where);
  return (
    <div className="flex min-h-0 flex-1 flex-col text-xs">
      {filters.length > 0 && (
        <div className="flex shrink-0 items-center gap-1.5 border-b border-border px-2 py-1">
          {filters.map(([column, value]) => (
            <span key={column} className="rounded bg-muted px-1.5 py-0.5">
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
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full border-collapse">
          <thead className="sticky top-0 bg-background text-left text-muted-foreground">
            <tr>
              {table.columns.map((column) => (
                <th key={column.name} className="px-2 py-1 font-medium">
                  {column.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.id}
                className="cursor-pointer border-t border-border hover:bg-muted"
                onClick={() => run(`row ${table.name} ${row.id}`)}
              >
                {table.columns.map((column) => (
                  <td key={column.name} className="px-2 py-1">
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
        </table>
        {rows.length === 0 && <p className={EMPTY}>No rows match.</p>}
      </div>
    </div>
  );
}

function Record(props: PaneProps) {
  const run = runFrom(props);
  const [name, id] = (props.pane.context.resource?.id ?? '').split('/');
  const table = tableOf(name);
  const row = rowOf(name, id);
  if (!row) return <p className={EMPTY}>Click a row in a table.</p>;
  return (
    <dl className="grid min-h-0 flex-1 auto-rows-min grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 overflow-auto p-3 text-xs">
      {table.columns.map((column) => (
        <div key={column.name} className="contents">
          <dt className="text-muted-foreground">{column.name}</dt>
          <dd>
            {column.references ? (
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
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Schema(props: PaneProps) {
  const run = runFrom(props);
  const table = tableOf(props.pane.context.resource?.id ?? '');
  if (!table) return <p className={EMPTY}>Pick a table.</p>;
  return (
    <div className="min-h-0 flex-1 overflow-auto p-3 text-xs">
      <p className="mb-2 font-medium">{table.name}</p>
      {table.columns.map((column) => (
        <div key={column.name} className="flex gap-2 py-0.5">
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
