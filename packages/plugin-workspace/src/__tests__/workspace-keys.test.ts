import assert from 'node:assert/strict';
import { test } from 'node:test';
import { adjacentPane, workspaceKeyMode } from '../keys.ts';
import { createWorkspaceStore } from '../store.ts';

test('workspace mode is context; directional focus follows nested saved splits without an undo step', () => {
  const store = createWorkspaceStore();
  for (const line of [
    'insert right editor --name a',
    'split row editor --name b',
    'split column terminal --name c',
    'focus /a',
  ])
    assert.equal(store.runLine(line).ok, true, line);
  assert.equal(adjacentPane(store.getSnapshot(), 'right'), '/b');
  assert.equal(adjacentPane(store.getSnapshot(), 'left'), null);
  store.runLine('keys.mode workspace');
  assert.equal(workspaceKeyMode(store.getSnapshot()), true);
  store.runLine('keys.navigate right');
  store.runLine('keys.navigate down');
  assert.equal(store.getSnapshot().view.focus, '/c');
  store.runLine('undo');
  assert.equal(
    store.getSnapshot().graph.nodes.some((n) => n.name === 'c'),
    false
  );
});

test('directional focus does not jump diagonally into an overlapping column', () => {
  const store = createWorkspaceStore();
  for (const line of [
    'insert right editor --name a',
    'split column editor --name bottom',
    'focus /a',
    'split row editor --name right',
    'resize /split2 3,1',
    'focus /bottom',
    'split column editor --name lower',
    'resize /split1 1,1,8',
    'focus /bottom',
    'split row editor --name diagonal',
    'resize /split3 1,3',
    'focus /a',
  ])
    assert.equal(store.runLine(line).ok, true, line);
  assert.equal(adjacentPane(store.getSnapshot(), 'right'), '/right');
  store.runLine('focus /diagonal');
  assert.equal(adjacentPane(store.getSnapshot(), 'left'), '/bottom');
});
