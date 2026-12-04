import assert from 'node:assert/strict';
import { test } from 'node:test';

import { coreCommands, createRegistry } from '../commands.ts';
import { LAYOUTS } from '../layouts.ts';
import { allPanes, emptyState, layoutOf, outline } from '../model.ts';
import { complete, help, parseLine } from '../parse.ts';
import {
  createRegistryWithPlugins,
  createWorkspaceStore,
  memoryPersistence,
} from '../store.ts';

function workspace(lines: string[] = []) {
  const store = createWorkspaceStore();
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

const order = (store: ReturnType<typeof workspace>) => {
  const layout = layoutOf(store.getSnapshot().graph, '/');
  return layout?.type === 'split'
    ? layout.children.map((child) => child.name)
    : [layout?.name];
};

test('insert left and right place the pane on that side of the anchor', () => {
  const store = workspace([
    'insert right editor --name a',
    'insert right editor --name b',
  ]);
  store.runLine('insert left terminal --anchor /b --name c');
  assert.deepEqual(order(store), ['a', 'c', 'b']);
  store.runLine('insert right terminal --anchor /a --name d');
  assert.deepEqual(order(store), ['a', 'd', 'c', 'b']);
});

test('split column nests a column inside a row, and close gives the space back', () => {
  const store = workspace([
    'insert right editor --name a',
    'split row editor --name b',
    'split column terminal --name t',
  ]);
  assert.deepEqual(outline(store.getSnapshot().graph), [
    'split1/  row 1:1',
    '  a  editor',
    '  split2/  column 1:1',
    '    b  editor',
    '    t  terminal',
  ]);
  store.runLine('close /t');
  assert.deepEqual(order(store), ['a', 'b']);
  assert.equal(store.runLine('close /a').ok, true);
  const last = store.runLine('close /b');
  assert.equal(last.ok === false && last.error.code, 'last_pane');
});

test('a typed line, a JSON line and a dispatched command are the same command', () => {
  const state = emptyState();
  const registry = createRegistryWithPlugins();
  const typed = parseLine(
    'insert-pane left terminal --cwd "/workspace/apps/web"',
    state,
    registry
  );
  const json = parseLine(
    '{"name":"pane.insert","args":{"side":"left","kind":"terminal","cwd":"/workspace/apps/web"}}',
    state,
    registry
  );
  assert.deepEqual(typed, json);
  assert.deepEqual(typed, {
    ok: true,
    command: {
      name: 'pane.insert',
      args: { side: 'left', kind: 'terminal', cwd: '/workspace/apps/web' },
    },
  });
});

test('bad input changes nothing and says why', () => {
  const store = workspace(['insert right editor --name a']);
  const before = store.getSnapshot();
  const wrongSide = store.dispatch({
    name: 'pane.insert',
    args: { side: 'diagonal' },
  });
  assert.equal(wrongSide.ok === false && wrongSide.error.code, 'invalid_args');
  const unknown = store.runLine('splt row');
  assert.equal(unknown.ok === false && unknown.error.code, 'unknown_command');
  assert.match(unknown.ok === false ? unknown.error.message : '', /split/);
  assert.equal(store.runLine('close /nope').ok, false);
  assert.equal(store.getSnapshot(), before);
});

test('each pane keeps its own folder', () => {
  const store = workspace(['layout grid']);
  store.runLine('cd src', { focus: '/web' });
  store.runLine('cd ..', { focus: '/db' });
  const cwd = Object.fromEntries(
    allPanes(store.getSnapshot().graph).map((p) => [p.name, p.context.cwd])
  );
  assert.deepEqual(cwd, {
    main: '/workspace',
    web: '/workspace/apps/web/src',
    db: '/workspace/packages',
    api: '/workspace/apps/api',
  });
  const listed = store.runLine('ls', { focus: '/web' });
  assert.equal(listed.ok && listed.output, 'app.tsx\norders.tsx\nroutes.tsx');
  assert.equal(store.runLine('cd nowhere', { focus: '/web' }).ok, false);
});

test('enter goes into a group and up comes back to it', () => {
  const store = workspace(['layout debug']);
  assert.equal(store.runLine('enter /servers').ok, true);
  assert.deepEqual(store.getSnapshot().view, {
    scope: '/servers',
    focus: '/servers/api',
  });
  assert.deepEqual(outline(store.getSnapshot().graph, '/servers'), [
    'split2/  row 1:0.5:0.5',
    '  api  terminal  cwd=/workspace/apps/api',
    '  web  terminal  cwd=/workspace/apps/web',
    '  db  terminal  cwd=/workspace/packages/db',
  ]);
  store.runLine('up');
  assert.deepEqual(store.getSnapshot().view, { scope: '/', focus: '/servers' });
  const leafEnter = store.runLine('enter /server-ts');
  assert.equal(leafEnter.ok === false && leafEnter.error.code, 'not_a_group');
});

test('undo walks back every change and redo replays it', () => {
  const store = workspace(['layout ide']);
  const start = store.getSnapshot().graph;
  store.runLine('split column terminal');
  store.runLine('move left /explorer');
  store.runLine('renderer terminal');
  const end = store.getSnapshot().graph;
  for (let i = 0; i < 3; i += 1) assert.equal(store.runLine('undo').ok, true);
  assert.deepEqual(store.getSnapshot().graph, start);
  for (let i = 0; i < 3; i += 1) assert.equal(store.runLine('redo').ok, true);
  assert.deepEqual(store.getSnapshot().graph, end);
  store.runLine('undo');
  store.runLine('close');
  assert.equal(store.canRedo(), false);
});

test('a saved workspace loads back to the same panes after a JSON round trip', () => {
  const persistence = memoryPersistence();
  const first = createWorkspaceStore({ persistence });
  first.runLine('layout debug');
  first.runLine('cd src', { focus: '/server-ts' });
  first.runLine('save mine');
  const second = createWorkspaceStore({ persistence });
  assert.equal(second.runLine('load mine').ok, true);
  assert.deepEqual(
    second.getSnapshot(),
    JSON.parse(JSON.stringify(first.getSnapshot()))
  );
  assert.deepEqual(second.saved(), ['mine']);
});

test('every layout script builds, with unique pane addresses', () => {
  for (const name of Object.keys(LAYOUTS)) {
    const store = createWorkspaceStore();
    const result = store.runLine(`layout ${name}`);
    assert.equal(
      result.ok,
      true,
      `${name}: ${result.ok === false && result.error.message}`
    );
    const addresses = allPanes(store.getSnapshot().graph).map(
      (pane) => pane.address
    );
    assert.equal(new Set(addresses).size, addresses.length);
    assert.ok(addresses.length >= 1);
  }
});

test('completion and help come from the command declarations', () => {
  const store = workspace(['layout grid']);
  const state = store.getSnapshot();
  const values = (line: string) =>
    complete(line, state, store.registry).map((s) => s.value);
  assert.deepEqual(values('ins'), ['insert-pane', 'insert']);
  assert.deepEqual(values('insert '), ['left', 'right', 'up', 'down']);
  assert.ok(values('insert left t').includes('terminal'));
  assert.ok(values('close ').includes('web'));
  assert.deepEqual(values('layout '), Object.keys(LAYOUTS));
  assert.ok(values('split --').includes('--cwd'));
  assert.match(help(store.registry), /ide:\n {2}ls /);
  assert.match(
    help(store.registry, 'split'),
    /usage: split <direction> <kind>/
  );
});

test('a plugin may only register commands under its own name', () => {
  const stray = {
    name: 'pane.steal',
    summary: '',
    mutates: false,
    args: { properties: {} },
  };
  assert.throws(
    () => createRegistry(coreCommands, { ide: [stray] }),
    /ide\.\*/
  );
  const clash = {
    name: 'ide.split',
    aliases: ['split'],
    summary: '',
    mutates: false,
    args: { properties: {} },
  };
  assert.throws(
    () => createRegistry(coreCommands, { ide: [clash] }),
    /registered twice/
  );
});
