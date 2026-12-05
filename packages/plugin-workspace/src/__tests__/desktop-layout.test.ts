import assert from 'node:assert/strict';
import { test } from 'node:test';

import { desktopExtension } from '../desktop-layout.ts';
import { allPanes, layoutOf } from '../model.ts';
import { createWorkspaceStore } from '../store.ts';

const surfaces = ['sidebar', 'chat', 'tools'].map((id) => ({
  id,
  pane: { title: id, icon: (): null => null, Visual: (): null => null },
}));

function desktop() {
  const extension = desktopExtension(surfaces, 1440);
  const store = createWorkspaceStore({ extensions: [extension] });
  const run = (line: string) => {
    const result = store.runLine(line);
    assert.equal(
      result.ok,
      true,
      `${line}: ${result.ok === false && result.error.message}`
    );
  };
  run('layout desktop');
  return { store, run, extension };
}

test('Desktop layout uses the live surfaces once, at classic widths', () => {
  const { store, run, extension } = desktop();
  const layout = layoutOf(store.getSnapshot().graph, '/');
  assert.equal(layout?.type, 'split');
  if (layout?.type !== 'split') return;
  assert.deepEqual(
    layout.children.map((node) => node.name),
    ['desktop.sidebar', 'desktop.chat', 'desktop.tools']
  );
  assert.deepEqual(layout.sizes, [300, 798, 340]);
  for (const { id } of surfaces) {
    assert.equal(extension.panes?.[`desktop.${id}.screen`].surfaceId, id);
    run(`desktop.${id}`);
    run(`desktop.${id}`);
  }
  assert.equal(allPanes(store.getSnapshot().graph).length, 3);
  // No generic split/insert operation may duplicate a live native surface.
  assert.equal(store.runLine('insert right desktop.chat.screen').ok, false);
});

test('live pane identity survives move, undo/redo and save/load without host state', () => {
  const { store, run } = desktop();
  const before = allPanes(store.getSnapshot().graph);
  run('move left /desktop.sidebar --target /desktop.chat');
  const moved = allPanes(store.getSnapshot().graph);
  assert.deepEqual(
    moved.map((pane) => pane.id).sort(),
    before.map((pane) => pane.id).sort()
  );
  run('save desktop-test');
  run('undo');
  assert.deepEqual(allPanes(store.getSnapshot().graph), before);
  run('redo');
  assert.deepEqual(allPanes(store.getSnapshot().graph), moved);
  run('layout zen');
  run('load desktop-test');
  assert.deepEqual(allPanes(store.getSnapshot().graph), moved);
  for (const pane of moved) assert.equal(pane.context.resource, undefined);
});
