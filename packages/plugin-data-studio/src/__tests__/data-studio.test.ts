import {
  allPanes,
  createWorkspaceStore,
  layoutOf,
  type PaneDefinition,
  type WorkspaceExtension,
} from '@constructive-desktop/plugin-workspace/kit';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { dataCommands, dataLayouts, KINDS } from '../commands.ts';

// The commands and layouts as the plugin registers them. The pane components
// need a browser, so the kinds stand in for them here.
const extension: WorkspaceExtension = {
  id: 'data',
  panes: Object.fromEntries(
    Object.values(KINDS).map((kind) => [kind, {} as PaneDefinition])
  ),
  commands: dataCommands,
  layouts: dataLayouts,
};

function studio(lines: string[]) {
  const store = createWorkspaceStore({ extensions: [extension] });
  for (const line of lines) {
    const result = store.runLine(line);
    assert.equal(
      result.ok,
      true,
      `${line}: ${result.ok === false && result.error.message}`
    );
  }
  return store;
}

const resources = (store: ReturnType<typeof studio>) =>
  Object.fromEntries(
    allPanes(store.getSnapshot().graph).map((pane) => [
      pane.name,
      pane.context.resource?.id,
    ])
  );

test('each layout builds from its script, mixing data and built-in panes', () => {
  for (const name of Object.keys(dataLayouts)) studio([`layout ${name}`]);
  const kinds = allPanes(studio(['layout studio']).getSnapshot().graph).map(
    (pane) => pane.kind
  );
  assert.deepEqual(
    [...kinds].sort(),
    [
      'data.record',
      'data.schema',
      'data.table',
      'data.tables',
      'editor',
      'terminal',
    ].sort()
  );
});

test('the record pane follows the selection instead of piling up', () => {
  const store = studio(['table orders', 'row orders 1002', 'row customers 4']);
  assert.deepEqual(resources(store), {
    orders: 'orders',
    record: 'customers/4',
  });
  assert.equal(store.getSnapshot().view.focus, '/orders');
  assert.equal(store.runLine('row orders 9').ok, false);
});

test('a filter is pane state: it undoes and survives save and load', () => {
  const store = studio(['table orders', 'where status paid', 'save']);
  assert.equal(resources(store).orders, 'orders?status=paid');
  store.runLine('unfilter');
  assert.equal(resources(store).orders, 'orders');
  store.runLine('undo');
  assert.equal(resources(store).orders, 'orders?status=paid');
  studio([]);
  store.runLine('layout zen');
  store.runLine('load');
  assert.equal(resources(store).orders, 'orders?status=paid');
  assert.equal(store.runLine('where colour red --target /orders').ok, false);
  assert.equal(store.runLine('table orders --where stauts=paid').ok, false);
});

test('a table pane with no table refuses a filter, and a named pane is new', () => {
  const store = studio([
    'table orders',
    'split row data.table --name empty',
    'table orders --name again',
  ]);
  assert.equal(store.runLine('where status paid --target /empty').ok, false);
  assert.equal(store.runLine('unfilter --target /empty').ok, false);
  assert.deepEqual(Object.keys(resources(store)).sort(), [
    'again',
    'empty',
    'orders',
  ]);
});

test('the core commands arrange data panes like any other pane', () => {
  const store = studio([
    'table orders',
    'split column data.table --resource table:customers --name customers',
    'move left /orders --target /customers',
  ]);
  const root = layoutOf(store.getSnapshot().graph, '/');
  assert.equal(root?.type, 'split');
  assert.deepEqual(
    root?.type === 'split' && root.children.map((child) => child.name),
    ['customers', 'orders']
  );
  assert.equal(store.runLine('insert right data.nope').ok, false);
});

test('an extension cannot add panes or commands outside its own name', () => {
  assert.throws(() =>
    createWorkspaceStore({
      extensions: [{ id: 'data', panes: { editor: {} as PaneDefinition } }],
    })
  );
  assert.throws(() =>
    createWorkspaceStore({
      extensions: [{ id: 'other', commands: dataCommands }],
    })
  );
});
