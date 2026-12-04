import assert from 'node:assert/strict';
import { test } from 'node:test';

import { rebase } from '../version-model.ts';

test('a save moves the edits of the saved version onto the new commit', () => {
  const entries = [{ id: 'opened', commitId: 'v1' }, { id: 'edited', commitId: 'v1' }];
  assert.deepEqual(rebase(entries, 'v1', 'v2').map(({ commitId }) => commitId), ['v2', 'v2']);
});

test('a version opened from the list keeps its own commit after a save of another version', () => {
  const entries = [{ id: 'latest', commitId: 'v3' }, { id: 'older', commitId: 'v1' }, { id: 'edited', commitId: 'v1' }];
  assert.deepEqual(rebase(entries, 'v1', 'v4').map(({ commitId }) => commitId), ['v3', 'v4', 'v4']);
});

test('the first save of a flow moves every unsaved entry onto it', () => {
  const entries: { commitId?: string }[] = [{}, {}];
  assert.deepEqual(rebase(entries, undefined, 'v1').map(({ commitId }) => commitId), ['v1', 'v1']);
});
