import assert from 'node:assert/strict';
import { test } from 'node:test';

import { browserPersistence } from '../browser-persistence.ts';

test('Desktop window saves cannot overwrite or appear among tab or other-project layouts', () => {
  const storage = {
    getItem: (key: string): string | null => Reflect.get(storage, key) ?? null,
    setItem: (key: string, value: string): void => {
      Reflect.set(storage, key, value);
    },
  };
  const tab = browserPersistence('project-a', 'tab', storage);
  const desktop = browserPersistence('project-a', 'window', storage);
  const other = browserPersistence('project-b', 'window', storage);
  const unscoped = browserPersistence(undefined, 'window', storage);
  tab.save('my-workspace', 'tab');
  desktop.save('my-workspace', 'desktop');
  desktop.save('native-only', 'desktop-only');
  other.save('my-workspace', 'other');
  unscoped.save('my-workspace', 'no-project');
  assert.equal(tab.load('my-workspace'), 'tab');
  assert.equal(desktop.load('my-workspace'), 'desktop');
  assert.equal(other.load('my-workspace'), 'other');
  assert.equal(unscoped.load('my-workspace'), 'no-project');
  assert.deepEqual(tab.list(), ['my-workspace']);
  assert.deepEqual(desktop.list(), ['my-workspace', 'native-only']);
  assert.deepEqual(other.list(), ['my-workspace']);
  assert.deepEqual(unscoped.list(), ['my-workspace']);
  assert.equal(tab.load('native-only'), null);
});
