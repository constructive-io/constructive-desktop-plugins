import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { WorkspaceExtension } from '../extension.ts';
import { keysOf } from '../keys.ts';
import { allPanes } from '../model.ts';
import { formatKey, paletteItems, searchPalette } from '../palette.ts';
import { paneExtension } from '../registry.ts';
import { createWorkspaceStore } from '../store.ts';

const reports: WorkspaceExtension = paneExtension('reports', {
  title: 'Reports',
  icon: (): null => null,
  Visual: (): null => null,
  text: () => 'reports',
});

function palette(lines: string[] = []) {
  const store = createWorkspaceStore({ extensions: [reports] });
  for (const line of ['layout ide', ...lines])
    assert.equal(store.runLine(line).ok, true, line);
  const items = () =>
    paletteItems(
      store.registry,
      keysOf(store.getSnapshot().graph),
      store.getSnapshot()
    );
  return { store, items };
}

test('the palette lists every command the terminal runs, plugin ones too', () => {
  const { store, items } = palette();
  const names = items().map((item) => item.name);
  for (const spec of store.registry.list())
    assert.ok(names.includes(spec.name), spec.name);
  const row = items().find((item) => item.name === 'reports.open');
  assert.equal(row.owner, 'reports');
  assert.equal(row.line, 'reports');
  // Every row is a line the terminal accepts as a command.
  for (const item of items())
    assert.ok(store.registry.get(item.line.split(' ')[0]), item.line);
});

test('a palette row shows the keys that run it', () => {
  const { items } = palette();
  const by = (line: string) => items().find((item) => item.line === line);
  assert.deepEqual(by('undo').keys, ['mod+z']);
  assert.deepEqual(by('toggle-terminal').keys, ['`', 'mod+`']);
  // A key bound to a command with arguments is a row of its own.
  assert.deepEqual(by('focus next').keys, [']']);
  assert.deepEqual(by('focus').keys, []);
  assert.deepEqual(by('reports').keys, []);
});

test('the palette follows bind and unbind', () => {
  const { items } = palette([
    'bind mod+j reports',
    'bind mod+shift+t "split column terminal"',
    'unbind mod+z',
  ]);
  const by = (line: string) => items().find((item) => item.line === line);
  assert.deepEqual(by('reports').keys, ['mod+j']);
  assert.deepEqual(by('split column terminal').keys, ['mod+shift+t']);
  assert.deepEqual(by('undo').keys, []);
});

test('a bound line is kept as written, spaces in quotes included', () => {
  const { store, items } = palette(['save "a  b"', `bind mod+l 'load "a  b"'`]);
  const row = items().find((item) => item.keys.includes('mod+l'));
  assert.equal(row.line, 'load "a  b"');
  assert.equal(store.runLine(row.line).ok, true);
});

test('searching the palette matches words, names, summaries and owners', () => {
  const { items } = palette();
  const lines = (query: string) =>
    searchPalette(items(), query).map((item) => item.line);
  assert.equal(lines('').length, items().length);
  assert.equal(lines('und')[0], 'undo');
  assert.ok(lines('reports').includes('reports'));
  assert.ok(lines('REPORTS pane').includes('reports'));
  assert.ok(lines('default keys').includes('keys.reset'));
  // A command that starts with the query comes before one that mentions it.
  const focus = lines('focus');
  assert.equal(focus[0], 'focus');
  assert.ok(focus.includes('focus next'));
  assert.deepEqual(lines('no-such-command'), []);
});

test('a chosen row runs as a terminal line, or waits for its arguments', () => {
  const { store, items } = palette();
  const by = (line: string) => items().find((item) => item.line === line);
  assert.equal(by('bind').needsArgs, true);
  assert.equal(by('reports').needsArgs, false);
  assert.equal(
    store.runLine(by('reports').line, { source: 'palette' }).ok,
    true
  );
  assert.equal(
    allPanes(store.getSnapshot().graph).filter(
      (pane) => pane.kind === 'reports.screen'
    ).length,
    1
  );
  assert.equal(store.log().at(-1).source, 'palette');
  for (const item of items().filter((row) => !row.needsArgs)) {
    const result = store.runLine(item.line);
    // It may be refused (nothing to redo), but never for missing arguments.
    if (result.ok === false)
      assert.notEqual(result.error.code, 'invalid_args', item.line);
  }
});

test('keys are shown the way the keyboard names them', () => {
  assert.equal(formatKey('mod+k'), 'Ctrl+K');
  assert.equal(formatKey('mod+shift+z'), 'Ctrl+Shift+Z');
  assert.equal(formatKey('mod+shift+z', true), '⌘⇧Z');
  assert.equal(formatKey('enter'), 'Enter');
  assert.equal(formatKey('`'), '`');
  assert.equal(formatKey('mod++'), 'Ctrl++');
  assert.equal(formatKey('shift'), 'Shift');
});

test('putting the default keys back leaves a pane named keys alone', () => {
  const { store } = palette(['insert right editor --name keys']);
  const before = store.getSnapshot().graph;
  assert.equal(store.runLine('keys.reset').ok, true);
  assert.deepEqual(store.getSnapshot().graph, before);
});
