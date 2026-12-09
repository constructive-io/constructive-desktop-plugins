import { validateGraph } from '@fbp/evaluator';
import { type Edge, getNode, SUBNET } from '@fbp/spec';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { coreCommands, createRegistry } from '../commands.ts';
import type { WorkspaceExtension } from '../extension.ts';
import { changedPaths, hashOf } from '../hash.ts';
import { LAYOUTS } from '../layouts.ts';
import { keyOf, keysOf } from '../keys.ts';
import {
  allPanes,
  emptyState,
  folder,
  folderOf,
  layoutOf,
  nodeAt,
  outline,
  setAt,
  shown,
  valueAt,
  viewOf,
} from '../model.ts';
import { complete, help, parseLine } from '../parse.ts';
import {
  checkProp,
  defineProps,
  linksOf,
  paramsOf,
  propsOf,
  withProp,
  withRef,
} from '../props.ts';
import {
  createRegistryWithPlugins,
  createWorkspaceStore,
  memoryPersistence,
} from '../store.ts';
import {
  checkVersions,
  OLDEST_SUPPORTED_VERSION,
  WORKSPACE_VERSION,
} from '../version.ts';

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

// Where the view is. It also keeps the target, the active process and the
// order of use, which have their own tests.
const where = (store: ReturnType<typeof workspace>) => {
  const { scope, focus } = store.getSnapshot().view;
  return { scope, focus };
};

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
  assert.deepEqual(where(store), {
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
  assert.deepEqual(where(store), { scope: '/', focus: '/servers' });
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

test('moving a pane beside its own two-pane split keeps the pane', () => {
  const store = workspace([
    'insert right editor --name a',
    'insert right editor --name b',
    'focus /b',
    'split column terminal --name c',
  ]);
  assert.equal(store.runLine('move left /split2 --target /c').ok, true);
  assert.deepEqual(order(store), ['a', 'c', 'b']);
});

test('closing or grouping a split keeps the view on something that exists', () => {
  const closing = workspace([
    'insert right editor --name a',
    'insert right editor --name b',
    'split column terminal --name c',
    'group /c --name g',
    'enter /g',
  ]);
  // /split2 holds b and the group the view is inside.
  assert.equal(closing.runLine('close /split2').ok, true);
  assert.deepEqual(where(closing), { scope: '/', focus: '/a' });

  const grouping = workspace(['layout debug', 'enter /servers']);
  const ids = allPanes(grouping.getSnapshot().graph).map((p) => p.id);
  assert.equal(grouping.runLine('group /split1 --name outer').ok, true);
  assert.deepEqual(where(grouping), {
    scope: '/outer/servers',
    focus: '/outer/servers/api',
  });
  // A pane keeps its id when grouping changes its address.
  assert.deepEqual(
    allPanes(grouping.getSnapshot().graph)
      .map((p) => p.id)
      .sort(),
    [...ids].sort()
  );
});

test('a pane name cannot contain a slash', () => {
  const store = workspace(['layout debug']);
  const before = store.getSnapshot();
  const result = store.runLine('insert right editor --name servers/api');
  assert.equal(result.ok === false && result.error.code, 'invalid_args');
  assert.equal(store.getSnapshot(), before);
});

test('open does not focus a pane in a group that is not on screen', () => {
  const store = workspace([
    'open /workspace/README.md',
    'group /README-md --name docs',
    'insert right terminal --name t',
  ]);
  assert.equal(store.runLine('open /workspace/README.md').ok, true);
  const { view } = store.getSnapshot();
  assert.equal(view.scope, '/');
  assert.equal(view.focus, '/README-md');
});

test('the backtick command opens a bottom terminal in the focused folder and closes it', () => {
  const store = workspace(['layout grid', 'focus /api']);
  store.runLine(keysOf(store.getSnapshot().graph)['`']);
  const layout = layoutOf(store.getSnapshot().graph, '/');
  assert.equal(layout?.type === 'split' && layout.direction, 'column');
  assert.equal(
    layout?.type === 'split' && layout.children.at(-1)?.name,
    'panel'
  );
  const panel = allPanes(store.getSnapshot().graph).find(
    (p) => p.name === 'panel'
  );
  assert.equal(panel?.context.cwd, '/workspace/apps/api');
  store.runLine('toggle-terminal');
  assert.equal(
    allPanes(store.getSnapshot().graph).some((p) => p.name === 'panel'),
    false
  );
});

test('the terminal toggle leaves a pane the user named panel alone', () => {
  const store = workspace([
    'insert right editor --name panel',
    'insert right editor --name b',
  ]);
  const names = () => allPanes(store.getSnapshot().graph).map((p) => p.name);
  store.runLine('toggle-terminal');
  assert.deepEqual(names().sort(), ['b', 'panel', 'panel1']);
  // Focus the split that closing the terminal removes.
  assert.equal(store.runLine(`focus /${order(store)[0]}`).ok, true);
  store.runLine('toggle-terminal');
  assert.deepEqual(names().sort(), ['b', 'panel']);
  assert.equal(store.runLine('split column terminal').ok, true);
});

test('set changes one prop of a split or a pane', () => {
  const store = workspace([
    'insert right editor --name a',
    'insert right terminal --name b',
  ]);
  const sizes = () => {
    const root = layoutOf(store.getSnapshot().graph, '/');
    return root?.type === 'split' ? root.sizes : null;
  };
  assert.equal(store.runLine('set sizes 1,3 --target /split1').ok, true);
  assert.deepEqual(sizes(), [1, 3]);
  const dragged = store.dispatch({
    name: 'node.set',
    args: { target: '/split1', prop: 'sizes', value: [2.5, 1] },
  });
  assert.equal(dragged.ok, true);
  assert.deepEqual(sizes(), [2.5, 1]);
  store.runLine('undo');
  assert.deepEqual(sizes(), [1, 3]);
  assert.equal(
    store.runLine('set cwd /workspace/apps/api --target /b').ok,
    true
  );
  assert.equal(
    allPanes(store.getSnapshot().graph).find((p) => p.name === 'b')?.context
      .cwd,
    '/workspace/apps/api'
  );
  assert.equal(store.runLine('set title 2026 --target /b').ok, true);
  assert.equal(store.runLine('set sizes "1, 3" --target /split1').ok, true);
  assert.equal(store.runLine('set renderer termnal --target /b').ok, false);
  assert.equal(store.runLine('set sizes 1 --target /split1').ok, false);
  assert.equal(
    store.runLine('set sizes Infinity,1 --target /split1').ok,
    false
  );
  assert.equal(store.runLine('set color red --target /b').ok, false);
});

test('keys are workspace state: bind, undo, save and load', () => {
  const store = workspace(['layout zen']);
  const press = {
    metaKey: false,
    ctrlKey: true,
    altKey: false,
    shiftKey: false,
  };
  assert.equal(keyOf({ ...press, key: 'j' }), 'mod+j');
  assert.equal(
    keyOf({ ...press, ctrlKey: false, shiftKey: true, key: ':' }),
    ':'
  );
  assert.equal(store.runLine('bind Ctrl+J "split column terminal"').ok, true);
  assert.equal(
    keysOf(store.getSnapshot().graph)['mod+j'],
    'split column terminal'
  );
  assert.equal(store.runLine('unbind u').ok, true);
  assert.equal(keysOf(store.getSnapshot().graph).u, undefined);
  const bad = store.runLine('bind mod+k nonsense');
  assert.equal(bad.ok === false && bad.error.code, 'unknown_command');
  store.runLine('save keyed');
  store.runLine('undo');
  assert.equal(keysOf(store.getSnapshot().graph).u, 'up');
  store.runLine('layout grid');
  assert.equal(
    keysOf(store.getSnapshot().graph)['mod+j'],
    'split column terminal'
  );
  store.runLine('keys.reset');
  assert.equal(keysOf(store.getSnapshot().graph)['mod+j'], undefined);
  store.runLine('load keyed');
  assert.equal(
    keysOf(store.getSnapshot().graph)['mod+j'],
    'split column terminal'
  );
  assert.equal(keysOf(store.getSnapshot().graph).u, undefined);
});

test('a saved workspace is a graph the FBP packages read', () => {
  const store = workspace([
    'layout debug',
    'bind mod+j "split column terminal"',
  ]);
  const graph = JSON.parse(JSON.stringify(store.getSnapshot().graph));
  const definitions = store.definitions();
  assert.deepEqual(validateGraph(graph, { definitions }), []);
  assert.deepEqual(store.issues(), []);
  for (const pane of allPanes(graph))
    assert.equal(getNode(graph, pane.address)?.name, pane.name, pane.address);
  assert.equal(getNode(graph, '/servers')?.type, SUBNET);
  // A node of a type nothing defines is found, and so is a type given twice.
  const unknown = {
    ...graph,
    nodes: [...graph.nodes, { name: 'odd', type: 'pane:nothing' }],
  };
  assert.deepEqual(
    validateGraph(unknown, { definitions }).map((issue) => issue.code),
    ['UNKNOWN_TYPE']
  );
  assert.equal(
    validateGraph(graph, {
      definitions: [...definitions, definitions[0]],
    })[0].code,
    'DUPLICATE_DEFINITION'
  );
});

test('a registered plugin pane opens by its own word and is reused', async () => {
  const { paneExtension, registerWorkspaceExtension, workspaceOffers } =
    await import('../registry.ts');
  const pane = {
    title: 'Reports',
    icon: (): null => null,
    Visual: (): null => null,
  };
  registerWorkspaceExtension(
    paneExtension('reports', { ...pane, text: () => 'reports' })
  );
  const store = createWorkspaceStore({
    extensions: workspaceOffers() as WorkspaceExtension[],
  });
  for (const line of ['layout ide', 'reports', 'focus /explorer', 'reports'])
    assert.equal(store.runLine(line).ok, true, line);
  const open = allPanes(store.getSnapshot().graph).filter(
    (entry) => entry.kind === 'reports.screen'
  );
  assert.equal(open.length, 1);
  assert.equal(store.getSnapshot().view.focus, open[0].address);
  // Only its own word opens it, and only once.
  assert.equal(store.runLine('insert left reports.screen').ok, false);
  assert.equal(store.runLine('split').ok, true);
  assert.equal(store.runLine('insert left').ok, true);
  assert.equal(store.runLine('focus /explorer').ok, true);
  assert.equal(store.runLine('reports').ok, true);
  assert.equal(
    allPanes(store.getSnapshot().graph).filter(
      (entry) => entry.kind === 'reports.screen'
    ).length,
    1
  );
  assert.equal(store.getSnapshot().view.focus, open[0].address);
});

test('a plugin built for a compatible Workspace version loads', () => {
  const reports: WorkspaceExtension = {
    id: 'reports',
    workspaceVersion: WORKSPACE_VERSION,
    commands: [
      {
        name: 'reports.refresh',
        summary: 'Refresh.',
        mutates: false,
        args: { properties: {} },
        run: (state) => state,
      },
    ],
  };
  const oldest = { id: 'oldest', workspaceVersion: OLDEST_SUPPORTED_VERSION };
  // A plugin that names no version is taken as it is.
  const plain: WorkspaceExtension = { id: 'plain' };
  const { accepted, refused } = checkVersions([reports, oldest, plain]);
  assert.deepEqual(accepted, [reports, oldest, plain]);
  assert.deepEqual(refused, []);
  const store = createWorkspaceStore({ extensions: accepted });
  assert.equal(store.runLine('reports.refresh').ok, true);
});

test('a plugin built for an incompatible Workspace version is refused with the reason', () => {
  const run = () => {
    throw new Error('ran a plugin built for another Workspace');
  };
  const newer: WorkspaceExtension = {
    id: 'newer',
    workspaceVersion: WORKSPACE_VERSION + 1,
    commands: [
      {
        name: 'newer.go',
        summary: 'Go.',
        mutates: false,
        args: { properties: {} },
        run,
      },
    ],
  };
  const older = { id: 'older', workspaceVersion: OLDEST_SUPPORTED_VERSION - 1 };
  const broken = { id: 'broken', workspaceVersion: '1' as unknown as number };
  const fine: WorkspaceExtension = {
    id: 'fine',
    workspaceVersion: WORKSPACE_VERSION,
  };
  const { accepted, refused } = checkVersions([newer, older, broken, fine]);
  assert.deepEqual(accepted, [fine]);
  assert.deepEqual(
    refused.map(({ id }) => id),
    ['newer', 'older', 'broken']
  );
  assert.equal(
    refused[0].reason,
    `newer was built for Workspace version ${WORKSPACE_VERSION + 1}, and this is version ${WORKSPACE_VERSION}. Update Workspace to use it.`
  );
  assert.match(refused[1].reason, /Update older to use it\./);
  assert.match(refused[2].reason, /not a version number/);
  // What was refused added nothing, so it cannot fail when used.
  const store = createWorkspaceStore({ extensions: accepted });
  const result = store.runLine('newer.go');
  assert.equal(result.ok, false);
});

test('a malformed Workspace version is refused with a reason and never throws', () => {
  const circular: { self?: unknown } = {};
  circular.self = circular;
  const odd: [string, unknown, RegExp][] = [
    ['bigint', 1n, /bigint names Workspace version 1n, which is not/],
    ['circular', circular, /version an object, which is not/],
    ['text', '1', /version "1", which is not/],
    ['nan', NaN, /version NaN, which is not/],
    ['half', 1.5, /version 1.5, which is not/],
    ['nothing', null, /version null, which is not/],
    ['symbol', Symbol('v'), /version a symbol, which is not/],
    ['fn', () => 1, /version a function, which is not/],
    ['list', [1], /version a list, which is not/],
  ];
  const throwing = {
    id: 'throwing',
    get workspaceVersion(): number {
      throw new Error('no version for you');
    },
  };
  const revoked = Proxy.revocable({}, {});
  revoked.revoke();
  const fine: WorkspaceExtension = {
    id: 'fine',
    workspaceVersion: WORKSPACE_VERSION,
  };
  const offers = [
    ...odd.map(([id, workspaceVersion]) => ({ id, workspaceVersion })),
    throwing,
    { id: 'revoked', workspaceVersion: revoked.proxy },
    revoked.proxy,
    null,
    7,
    { workspaceVersion: 2n },
    fine,
  ] as unknown as WorkspaceExtension[];
  const { accepted, refused } = checkVersions(offers);
  assert.deepEqual(accepted, [fine]);
  assert.equal(refused.length, offers.length - 1);
  odd.forEach(([id, , reason], index) => {
    assert.equal(refused[index].id, id);
    assert.match(refused[index].reason, reason);
  });
  const rest = refused.slice(odd.length).map(({ reason }) => reason);
  assert.deepEqual(rest, [
    'throwing names a Workspace version that cannot be read.',
    'revoked names a Workspace version that cannot be read.',
    'A plugin with no id names a Workspace version that cannot be read.',
    'null was offered to Workspace, which is not a plugin.',
    '7 was offered to Workspace, which is not a plugin.',
    'A plugin with no id names Workspace version 2n, which is not a version number.',
  ]);
});

test('a value shaped like a reference or a literal is saved as a literal and read back as given', () => {
  const data = { name: 'data', type: 'json', default: { a: 1 } };
  const node = { name: 'n', type: 't' };
  for (const value of [
    { ref: '/graph/price' },
    { literal: 1 },
    { literal: null },
  ]) {
    const set = withProp(node, data, value);
    // Saved as the FBP escape, so nothing reads it as a reference.
    assert.deepEqual(set.props, [
      { name: 'data', type: 'json', value: { literal: value } },
    ]);
    assert.deepEqual(propsOf(set, [data]), { data: value });
    assert.deepEqual(
      propsOf(set, [data], () => assert.fail('It is not a reference.')),
      { data: value }
    );
    assert.deepEqual(paramsOf(set, [data]), [
      { name: 'data', value, options: undefined },
    ]);
    assert.deepEqual(linksOf([set], '/graph'), []);
  }
  // A reference is still one, and a value with nothing kept is the default.
  const fed = withRef(node, data, '/graph/price');
  assert.deepEqual(
    propsOf(fed, [data], () => 7),
    { data: 7 }
  );
  assert.deepEqual(paramsOf(fed, [data]), [
    { name: 'data', value: '@/graph/price' },
  ]);
  assert.deepEqual(propsOf(node, [data]), { data: { a: 1 } });
});

test('a property is checked against its definition and a default is not stored', () => {
  const size = {
    name: 'size',
    type: 'integer',
    default: 2,
    schema: { minimum: 0, maximum: 9 },
  };
  const mode = { name: 'mode', type: 'string', options: ['a', 'b'] };
  const node = { name: 'n', type: 't' };
  const set = withProp(node, size, '7');
  assert.deepEqual(set.props, [{ name: 'size', type: 'integer', value: 7 }]);
  assert.deepEqual(withProp(set, size, 2).props, []);
  assert.deepEqual(propsOf(node, [size, mode]), { size: 2, mode: null });
  assert.deepEqual(paramsOf(set, [size, mode]), [
    { name: 'size', value: 7, options: undefined },
    { name: 'mode', value: null, options: ['a', 'b'] },
  ]);
  assert.throws(() => checkProp(size, 10), /whole number from 0 to 9/);
  assert.throws(() => checkProp(size, ''), /a number/);
  assert.throws(() => checkProp(mode, 'c'), /one of a, b/);
  assert.throws(() => checkProp(mode, [4]), /text/);
  assert.equal(checkProp({ name: 'label', type: 'string' }, 4), '4');
});

test('the pane in use is a prop of the context node, saved but not an undo step', () => {
  const persistence = memoryPersistence();
  const store = createWorkspaceStore({ persistence });
  for (const line of [
    'insert right terminal --name a',
    'insert right terminal --name b',
    'focus /a',
  ])
    assert.equal(store.runLine(line).ok, true, line);
  const context = () => nodeAt(store.getSnapshot().graph, '/workspace');
  const [a, b] = allPanes(store.getSnapshot().graph).map((p) => p.id);
  assert.deepEqual(context().props, [
    { name: 'scope', type: 'json', value: '/' },
    { name: 'focus', type: 'json', value: '/a' },
    // No pane here is one a file opens in.
    { name: 'active', type: 'json', value: a },
    { name: 'recent', type: 'json', value: [a, b] },
  ]);
  assert.deepEqual(store.issues(), []);

  // It is not a pane: it is not listed, drawn or changed by pane commands.
  assert.equal(allPanes(store.getSnapshot().graph).length, 2);
  assert.equal(store.runLine('close /workspace').ok, false);
  assert.equal(store.runLine('enter /workspace').ok, false);
  store.runLine('insert right terminal --name workspace');
  assert.equal(context().type, 'workspace:context');
  store.runLine('undo');

  // A saved workspace opens on the pane that was in use.
  store.runLine('save here');
  store.runLine('focus /b');
  store.runLine('load here');
  assert.equal(store.getSnapshot().view.focus, '/a');

  // Moving between panes leaves nothing to undo: one undo takes back the load.
  store.runLine('focus /b');
  store.runLine('undo');
  assert.equal(store.getSnapshot().view.focus, '/b');
  assert.equal(context().props[1].value, '/b');
});

test('a pane added in another group shows that group, also after a load', () => {
  const persistence = memoryPersistence();
  const store = createWorkspaceStore({ persistence });
  for (const line of [
    'insert right terminal --name a',
    'insert right terminal --name b',
    'group /b --name g',
    'insert right terminal --anchor /g/b',
    'save grouped',
    'load grouped',
  ])
    assert.equal(store.runLine(line).ok, true, line);
  const { scope, focus } = store.getSnapshot().view;
  assert.equal(scope, '/g');
  assert.equal(focus.startsWith('/g/'), true);
});

test('a hash says what a graph holds, not how it is written down', () => {
  const store = createWorkspaceStore();
  for (const line of [
    'insert right terminal --name a',
    'insert right terminal --name b',
    'split column terminal',
  ])
    assert.equal(store.runLine(line).ok, true, line);
  const { graph } = store.getSnapshot();
  const reversed = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(reversed)
      : value && typeof value === 'object'
        ? Object.fromEntries(
            Object.entries(value)
              .reverse()
              .map(([key, item]) => [key, reversed(item)])
          )
        : value;
  // Keys, nodes and props in another order, and edges into different
  // containers swapped: the same graph.
  const rewritten = reversed(graph) as typeof graph;
  rewritten.nodes = [...rewritten.nodes].reverse().map((node) => ({
    ...node,
    ...(node.props ? { props: [...node.props].reverse() } : {}),
  }));
  const into = (name: string) =>
    graph.edges.filter((edge) => edge.dst.node === name);
  const containers = [...new Set(graph.edges.map((edge) => edge.dst.node))];
  assert.equal(containers.length > 1, true);
  rewritten.edges = reversed(
    [...containers].reverse().flatMap(into)
  ) as typeof graph.edges;
  assert.notEqual(JSON.stringify(rewritten), JSON.stringify(graph));
  assert.equal(hashOf(rewritten), hashOf(graph));
  assert.match(hashOf(graph), /^[0-9a-f]{64}$/);

  // The order of a container's children is what is on screen, so it counts.
  const most = containers.find((name) => into(name).length > 1);
  const swapped = {
    ...graph,
    edges: [
      ...graph.edges.filter((edge) => edge.dst.node !== most),
      ...into(most).reverse(),
    ],
  };
  assert.notEqual(hashOf(swapped), hashOf(graph));

  // The definitions of a graph are part of what it holds, in any order.
  const type = (name: string, value: number) => ({
    context: 'js',
    category: 'asset',
    name,
    graph: {
      name,
      nodes: [
        {
          name: 'n',
          type: 'const:number',
          props: [{ name: 'value', type: 'number', value }],
        },
      ],
      edges: [] as Edge[],
    },
  });
  const [one, two] = [type('one', 1), type('two', 2)];
  const defined = { ...graph, definitions: [one, two] };
  assert.notEqual(hashOf(defined), hashOf(graph));
  assert.equal(hashOf({ ...graph, definitions: [two, one] }), hashOf(defined));
  assert.notEqual(
    hashOf({ ...graph, definitions: [one, type('two', 3)] }),
    hashOf(defined)
  );
  assert.deepEqual(
    changedPaths(graph, defined),
    ['/'],
    'definitions are of the graph itself'
  );
});

test('a change moves the hash of its node and of the folders above it only', () => {
  const persistence = memoryPersistence();
  const store = createWorkspaceStore({ persistence });
  for (const line of [
    'insert right terminal --name a',
    'insert right terminal --name b',
    'group /b --name g',
    'save start',
  ])
    assert.equal(store.runLine(line).ok, true, line);
  assert.deepEqual(store.changes(), []);
  const clean = store.runLine('status');
  assert.match(clean.ok && clean.output, /Nothing changed/);
  const before = {
    root: store.hash(),
    a: store.hash('/a'),
    g: store.hash('/g'),
    context: store.hash('/workspace'),
  };

  // Moving to another pane changes the context node and the root.
  store.runLine('focus /a');
  assert.deepEqual(store.changes(), ['/workspace']);
  assert.notEqual(store.hash('/workspace'), before.context);
  assert.notEqual(store.hash(), before.root);
  assert.equal(store.hash('/a'), before.a);
  assert.equal(store.hash('/g'), before.g);

  // Moving back does not: the context keeps which pane was used last.
  store.runLine('focus /g');
  assert.deepEqual(store.changes(), ['/workspace']);
  assert.equal(store.hash('/a'), before.a);
  assert.equal(store.hash('/g'), before.g);

  // A change inside a group is listed with the group above it.
  store.runLine('split row terminal --name c', { focus: '/g/b' });
  const paths = store.changes();
  assert.equal(paths.includes('/g'), true);
  assert.equal(paths.includes('/g/c'), true);
  assert.equal(paths.includes('/a'), false);
  assert.notEqual(store.hash('/g'), before.g);
  assert.equal(store.hash('/a'), before.a);
  const status = store.runLine('status');
  assert.match(status.ok && status.output, /Changed: .*\/g\/c/);

  // Saving, and loading, is where the next comparison starts.
  store.runLine('save next');
  assert.deepEqual(store.changes(), []);

  // The key bindings are a folder of the graph, and change as one.
  assert.equal(store.runLine('bind mod+j focus').ok, true);
  assert.deepEqual(store.changes(), ['/keys']);
  store.runLine('save next');
  store.runLine('load start');
  assert.deepEqual(store.changes(), []);
  assert.equal(store.hash('/g'), before.g);
  assert.equal(
    changedPaths(
      JSON.parse(persistence.load('start')),
      JSON.parse(persistence.load('next'))
    ).includes('/g/c'),
    true
  );
});

test('props read from fixed definitions have the type of each definition', () => {
  const definitions = defineProps([
    { name: 'size', type: 'number', default: 2 },
    { name: 'label', type: 'string', default: '' },
    { name: 'mode', type: 'string', default: 'a', options: ['a', 'b'] },
  ]);
  const values = propsOf({ name: 'n', type: 't' }, definitions);
  // These lines are checked by the compiler: no cast is needed to use them.
  const size: number = values.size;
  const label: string = values.label;
  const mode: 'a' | 'b' = values.mode;
  assert.deepEqual([size.toFixed(1), label.length, mode], ['2.0', 0, 'a']);
  // @ts-expect-error a property that is not defined cannot be read.
  assert.equal(values.nope, undefined);
});

test('one setter puts a node at any path, data or context', () => {
  const price = { name: 'price', type: 'number' };
  let state = setAt(
    emptyState(),
    '/graph',
    folder('graph', { nodes: [], edges: [] })
  );
  state = setAt(state, '/graph/price', price);
  assert.deepEqual(folderOf(state, 'graph').nodes, [price]);
  state = setAt(
    state,
    '/workspace/graph',
    shown('graph', { selected: 'price' })
  );
  assert.deepEqual(viewOf(state, 'graph'), { selected: 'price' });
  assert.equal(valueAt(state.graph, '/workspace/graph.selected'), 'price');
  assert.equal(valueAt(state.graph, '/workspace/graph.nope'), null);
  assert.equal(valueAt(state.graph, '/nowhere.focus'), undefined);
  assert.equal(valueAt(state.graph, '//workspace/graph.selected'), undefined);
  assert.equal(valueAt(state.graph, '/workspace/graph/.selected'), undefined);
  // Null takes the node away.
  state = setAt(state, '/graph/price', null);
  assert.deepEqual(folderOf(state, 'graph').nodes, []);
  assert.throws(() => setAt(state, '/graph/a', price), /must be named a/);
  assert.throws(() => setAt(state, '/nope/price', price), /No node at \/nope/);
  assert.throws(
    () => setAt(state, '/graph', { name: 'graph', type: 'number' }),
    /in use/
  );
});
