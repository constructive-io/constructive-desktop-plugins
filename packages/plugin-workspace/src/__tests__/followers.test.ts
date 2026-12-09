import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  allPanes,
  followed,
  layoutOf,
  leaderOf,
  outline,
  selectionOf,
} from '../model.ts';
import { createWorkspaceStore, memoryPersistence } from '../store.ts';

type Store = ReturnType<typeof createWorkspaceStore>;

function workspace(lines: string[] = [], persistence = memoryPersistence()) {
  const store = createWorkspaceStore({ persistence });
  for (const line of lines) run(store, line);
  return store;
}

function run(store: Store, line: string, focus?: string) {
  const result = store.runLine(line, focus ? { focus } : undefined);
  assert.equal(
    result.ok,
    true,
    `${line}: ${result.ok === false && result.error.message}`
  );
  return result;
}

const pane = (store: Store, address: string) =>
  allPanes(store.getSnapshot().graph).find((p) => p.address === address);
const byId = (store: Store, id?: string | null) =>
  allPanes(store.getSnapshot().graph).find((p) => p.id === id)?.address ?? null;
const target = (store: Store) => byId(store, store.getSnapshot().view.target);
const active = (store: Store) => byId(store, store.getSnapshot().view.active);
// What a follower's body is given to show.
const shows = (store: Store, address: string) => {
  const state = store.getSnapshot();
  return followed(state, pane(store, address)).context.resource?.id;
};

const TREE = [
  'insert right explorer --cwd /workspace --name tree',
  'open /workspace/README.md',
];

test('a file opens in the target, and a pane that is not targetable never becomes it', () => {
  const store = workspace(TREE);
  assert.equal(target(store), '/README-md');
  // Using the tree or a terminal leaves the target where it was.
  run(store, 'focus /tree');
  run(store, 'split column terminal --name term');
  assert.equal(store.getSnapshot().view.focus, '/term');
  assert.equal(target(store), '/README-md');
  // So a file opened from the tree lands beside the editor, not the tree.
  run(store, 'open /workspace/apps/web/src/app.tsx', '/tree');
  assert.deepEqual(outline(store.getSnapshot().graph), [
    'split1/  row 1:1',
    '  split2/  column 1:1',
    '    tree  explorer  cwd=/workspace',
    '    term  terminal',
    '  tabs1/  tabs, showing app-tsx',
    '    README-md  editor  file:/workspace/README.md  cwd=/workspace',
    '    app-tsx  editor  file:/workspace/apps/web/src/app.tsx  cwd=/workspace/apps/web/src',
  ]);
  assert.equal(target(store), '/app-tsx');
  // Any pane can be made a target, or stop being one.
  run(store, 'set targetable false --target /app-tsx');
  assert.equal(target(store), '/README-md');
});

test('a file that is already open is shown again, not opened twice', () => {
  const store = workspace([
    ...TREE,
    'open /workspace/apps/web/src/app.tsx',
    'open /workspace/README.md',
  ]);
  assert.equal(allPanes(store.getSnapshot().graph).length, 3);
  assert.equal(store.getSnapshot().view.focus, '/README-md');
  const tabs = layoutOf(store.getSnapshot().graph, '/');
  assert.equal(
    tabs.type === 'split' &&
      tabs.children[1].type === 'tabs' &&
      tabs.children[1].active,
    'README-md'
  );
});

test('a preview tab is replaced by the next preview and kept by opening it for good', () => {
  const store = workspace(TREE);
  const names = () =>
    allPanes(store.getSnapshot().graph)
      .filter((p) => p.kind === 'editor')
      .map((p) => `${p.name}${p.context.preview ? '?' : ''}`);
  run(store, 'open apps/web/src/app.tsx --preview', '/tree');
  assert.deepEqual(names(), ['README-md', 'app-tsx?']);
  // The next preview takes the same tab, whichever tab is in use.
  run(store, 'focus /README-md');
  run(store, 'open apps/web/src/routes.tsx --preview', '/tree');
  assert.deepEqual(names(), ['README-md', 'app-tsx?']);
  assert.equal(
    pane(store, '/app-tsx').context.resource.id,
    '/workspace/apps/web/src/routes.tsx'
  );
  // A double click opens the same file for good: the tab is kept.
  run(store, 'open apps/web/src/routes.tsx', '/tree');
  assert.deepEqual(names(), ['README-md', 'app-tsx']);
  run(store, 'open apps/web/src/orders.tsx --preview', '/tree');
  assert.deepEqual(names(), ['README-md', 'app-tsx', 'orders-tsx?']);
  run(store, 'pin /orders-tsx');
  assert.deepEqual(names(), ['README-md', 'app-tsx', 'orders-tsx']);
});

test('closing the tab in use shows the tab used before it, and the last tab is a plain pane again', () => {
  const store = workspace([
    ...TREE,
    'open /workspace/apps/web/src/app.tsx',
    'open /workspace/packages/db/schema.sql',
    'focus /README-md',
    'focus /schema-sql',
  ]);
  run(store, 'close');
  assert.equal(store.getSnapshot().view.focus, '/README-md');
  assert.equal(target(store), '/README-md');
  run(store, 'close /app-tsx');
  assert.deepEqual(outline(store.getSnapshot().graph), [
    'split1/  row 1:1',
    '  tree  explorer  cwd=/workspace',
    '  README-md  editor  file:/workspace/README.md  cwd=/workspace',
  ]);
});

test('switching tabs is not an undo step, and undo brings a closed tab back', () => {
  const store = workspace([...TREE, 'open /workspace/apps/web/src/app.tsx']);
  run(store, 'close /app-tsx');
  run(store, 'focus /tree');
  run(store, 'focus /README-md');
  run(store, 'undo');
  assert.notEqual(pane(store, '/app-tsx'), undefined);
});

test('the active process is the last pane used that has one of its own', () => {
  const store = workspace([
    ...TREE,
    'insert right properties --name props',
    'insert right editor --name source --follow active',
  ]);
  // Using a follower does not make it the active process.
  assert.equal(store.getSnapshot().view.focus, '/source');
  assert.equal(active(store), '/README-md');
  assert.equal(shows(store, '/source'), '/workspace/README.md');
  assert.equal(
    leaderOf(store.getSnapshot(), pane(store, '/props')).address,
    '/README-md'
  );
  // A new tab is the active process, and both followers move to it.
  run(store, 'open /workspace/apps/web/src/app.tsx', '/tree');
  assert.equal(active(store), '/app-tsx');
  assert.equal(shows(store, '/source'), '/workspace/apps/web/src/app.tsx');
  // The tree is a process too: its folder and its selection are followed.
  run(store, 'select-files /workspace/package.json', '/tree');
  run(store, 'focus /tree');
  assert.equal(active(store), '/tree');
  assert.deepEqual(selectionOf(store.getSnapshot(), pane(store, '/props')), [
    '/workspace/package.json',
  ]);
  assert.equal(shows(store, '/source'), '/workspace/package.json');
  const ps = run(store, 'ps').output;
  assert.match(ps, /\*\s+\/tree/);
  assert.match(ps, /\/source\s+follows active \(\/tree\)/);
});

test('a pane pinned to one process stays on it while the active process moves', () => {
  const store = workspace([
    ...TREE,
    'open /workspace/apps/web/src/app.tsx',
    'insert right editor --name pinned --follow /README-md',
    'insert right editor --name source --follow active',
  ]);
  run(store, 'focus /app-tsx');
  assert.equal(shows(store, '/pinned'), '/workspace/README.md');
  assert.equal(shows(store, '/source'), '/workspace/apps/web/src/app.tsx');
  // A follower is not a place a file opens in, and it cannot be followed.
  assert.equal(target(store), '/app-tsx');
  const chain = store.runLine('follow /pinned --target /source');
  assert.equal(chain.ok === false && chain.error.code, 'invalid_target');
  const self = store.runLine('follow /app-tsx --target /app-tsx');
  assert.equal(self.ok === false && self.error.code, 'same_pane');
  // Unfollow gives the pane its own process back.
  run(store, 'unfollow --target /pinned');
  assert.equal(shows(store, '/pinned'), undefined);
});

test('a follower whose leader closes follows the active process, and undo pins it again', () => {
  const store = workspace([
    ...TREE,
    'open /workspace/apps/web/src/app.tsx',
    'insert right editor --name pinned --follow /README-md',
  ]);
  const leader = pane(store, '/README-md').id;
  run(store, 'close /README-md');
  assert.equal(pane(store, '/pinned').context.process, '@active');
  assert.equal(shows(store, '/pinned'), '/workspace/apps/web/src/app.tsx');
  run(store, 'undo');
  assert.equal(pane(store, '/pinned').context.process, `@follow:${leader}`);
  assert.equal(shows(store, '/pinned'), '/workspace/README.md');
});

test('a linked tree opens its files in the pane it is linked to, until that pane closes', () => {
  const store = workspace([
    ...TREE,
    'insert right editor --name other',
    'link /other --target /tree',
  ]);
  run(store, 'focus /README-md');
  assert.equal(target(store), '/README-md');
  // The link wins over the target; an explicit pane wins over both.
  run(store, 'open apps/web/src/app.tsx', '/tree');
  assert.equal(
    pane(store, '/other').context.resource.id,
    '/workspace/apps/web/src/app.tsx'
  );
  run(store, 'open /workspace/package.json --pane /README-md', '/tree');
  const order = () =>
    outline(store.getSnapshot().graph).map((line) => line.trim().split(' ')[0]);
  assert.deepEqual(order(), [
    'split1/',
    'tree',
    'tabs1/',
    'README-md',
    'package-json',
    'other',
  ]);
  // With the linked pane gone the link is too, and the target is used.
  run(store, 'close /other');
  assert.equal(pane(store, '/tree').context.linkTo, undefined);
  run(store, 'open apps/web/src/routes.tsx', '/tree');
  assert.equal(order().at(-1), 'routes-tsx');
  assert.equal(order().length, 6);
});

test('with the target closed a file opens in the next pane that can take one, or in a new pane', () => {
  const store = workspace([...TREE, 'insert right editor --name spare']);
  run(store, 'focus /README-md');
  run(store, 'close /README-md');
  assert.equal(target(store), '/spare');
  run(store, 'close /spare');
  assert.equal(target(store), null);
  run(store, 'open apps/web/src/app.tsx', '/tree');
  assert.equal(target(store), '/app-tsx');
});

test('targets, tabs, followers and links survive a save and a load', () => {
  const persistence = memoryPersistence();
  const store = workspace(
    [
      ...TREE,
      'open /workspace/apps/web/src/app.tsx --preview',
      'insert right editor --name pinned --follow /README-md',
      'insert right properties --name props',
      'link /README-md --target /tree',
      'select-files /workspace/package.json --target /tree',
      'focus /README-md',
      'save kept',
    ],
    persistence
  );
  const saved = store.getSnapshot();
  const loaded = workspace(['load kept'], persistence);
  const state = loaded.getSnapshot();
  assert.deepEqual(state.view, saved.view);
  assert.deepEqual(outline(state.graph), outline(saved.graph));
  assert.equal(target(loaded), '/README-md');
  assert.equal(shows(loaded, '/pinned'), '/workspace/README.md');
  assert.equal(pane(loaded, '/app-tsx').context.preview, true);
  assert.equal(
    byId(loaded, pane(loaded, '/tree').context.linkTo),
    '/README-md'
  );
  assert.deepEqual(selectionOf(state, pane(loaded, '/tree')), [
    '/workspace/package.json',
  ]);
  assert.deepEqual(loaded.issues(), []);
});

test('the pointers keep to a pane when grouping changes its address', () => {
  const store = workspace([
    ...TREE,
    'insert right editor --name pinned --follow /README-md',
    'focus /README-md',
    'group /README-md --name g',
  ]);
  assert.equal(target(store), '/g/README-md');
  assert.equal(shows(store, '/pinned'), '/workspace/README.md');
});

test('grouping a tab groups its tabs, so no tab is a group', () => {
  const store = workspace([
    ...TREE,
    'open /workspace/apps/web/src/app.tsx',
    'group /app-tsx --name g',
  ]);
  assert.deepEqual(outline(store.getSnapshot().graph), [
    'split1/  row 1:1',
    '  tree  explorer  cwd=/workspace',
    '  g/  group, 2 panes',
  ]);
  assert.equal(target(store), '/g/app-tsx');
});

test('a file opened in a named pane of another group shows that group', () => {
  const store = workspace([
    ...TREE,
    'insert right editor --name spare',
    'group /spare --name g',
  ]);
  assert.equal(store.getSnapshot().view.scope, '/');
  run(store, 'open /workspace/package.json --pane /g/spare');
  assert.deepEqual(
    [store.getSnapshot().view.scope, store.getSnapshot().view.focus],
    ['/g', '/g/spare']
  );
});

test('with the target in a group off screen a file opens in an editor that is on it', () => {
  const store = workspace([
    ...TREE,
    'insert right editor --name spare',
    'group /README-md --name g',
    'enter /g',
    'focus /g/README-md',
    'up',
    'focus /tree',
  ]);
  assert.equal(target(store), '/g/README-md');
  run(store, 'open apps/web/src/app.tsx', '/tree');
  assert.equal(
    pane(store, '/spare').context.resource.id,
    '/workspace/apps/web/src/app.tsx'
  );
});

test('a command in a follower runs in the folder the follower shows', () => {
  const store = workspace([
    'insert right explorer --cwd /workspace/apps --name tree',
    'insert right explorer --name mirror --follow /tree',
  ]);
  assert.equal(run(store, 'pwd', '/mirror').output, '/workspace/apps');
  run(store, 'cd web', '/mirror');
  assert.equal(pane(store, '/tree').context.cwd, '/workspace/apps/web');
  assert.equal(pane(store, '/mirror').context.cwd, undefined);
});

test('a new pane cannot follow a follower, and a chain made later ends at its leader', () => {
  const store = workspace([
    ...TREE,
    'open /workspace/apps/web/src/app.tsx',
    'insert right editor --name one --follow /README-md',
  ]);
  const chain = store.runLine('insert right editor --follow /one');
  assert.equal(chain.ok === false && chain.error.code, 'invalid_target');
  // README-md is followed, then made a follower itself.
  run(store, 'follow /app-tsx --target /README-md');
  assert.equal(shows(store, '/one'), '/workspace/apps/web/src/app.tsx');
});
