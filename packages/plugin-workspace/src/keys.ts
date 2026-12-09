import { plainValue, storedValue } from '@fbp/spec';
import type { Graph } from '@fbp/types';

import type { CommandSpec } from './commands.ts';
import {
  FOLDER,
  type Json,
  layoutOf,
  type LayoutNode,
  setAt,
  shown,
  viewOf,
  WorkspaceError,
  type WorkspaceState,
} from './model.ts';

// A key map is workspace state: each key runs one terminal line. It is the
// `bindings` of the folder at /keys, so it saves, loads and undoes with the
// workspace. With no folder there, the keys are the default ones.
const KEYS = 'keys';
const BINDINGS = 'bindings';

export type KeyMap = Record<string, string>;

export const DEFAULT_KEYS: KeyMap = {
  'mod+z': 'undo',
  'mod+shift+z': 'redo',
  u: 'up',
  enter: 'enter',
  ']': 'focus next',
  '[': 'focus prev',
  '`': 'toggle-terminal',
  'mod+`': 'toggle-terminal',
};

export const keysOf = (graph: Graph): KeyMap =>
  (plainValue(
    graph.nodes
      .find((node) => node.name === KEYS && node.type === FOLDER)
      ?.props?.find((prop) => prop.name === BINDINGS)?.value
  ) as KeyMap | undefined) ?? DEFAULT_KEYS;

const MODIFIERS = ['mod', 'alt', 'shift'];

// "Ctrl+Shift+Z" and "shift+cmd+z" are both "mod+shift+z".
export function normalizeKey(text: string): string {
  const parts = text.trim().toLowerCase().split('+');
  // A trailing "+" is the plus key itself.
  const key = text.trim().endsWith('+') ? '+' : parts.pop();
  const names = new Set(
    parts
      .filter(Boolean)
      .map((part) =>
        ['ctrl', 'cmd', 'meta', 'control', 'command'].includes(part)
          ? 'mod'
          : part === 'option'
            ? 'alt'
            : part
      )
  );
  const unknown = [...names].find((name) => !MODIFIERS.includes(name));
  if (!key || unknown)
    throw new WorkspaceError(
      'invalid_args',
      `"${text}" is not a key. Write it like u, enter, mod+k or mod+shift+p.`
    );
  return [...MODIFIERS.filter((name) => names.has(name)), key].join('+');
}

export type KeyPress = {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
};

export function keyOf(event: KeyPress): string {
  const key = event.key === ' ' ? 'space' : event.key.toLowerCase();
  // Shift is part of a symbol already (":" not "shift+;"), so it only counts
  // with letters and named keys.
  const shift = event.shiftKey && (key.length > 1 || /[a-z]/.test(key));
  return [
    (event.metaKey || event.ctrlKey) && 'mod',
    event.altKey && 'alt',
    shift && 'shift',
    key,
  ]
    .filter(Boolean)
    .join('+');
}

const withKeys = (state: WorkspaceState, keys: KeyMap | null) =>
  // Only the folder of keys is taken away: a pane may be named keys too.
  !keys && !state.graph.nodes.some((n) => n.name === KEYS && n.type === FOLDER)
    ? state
    : setAt(
        state,
        `/${KEYS}`,
        keys && {
          name: KEYS,
          type: FOLDER,
          props: [
            { name: BINDINGS, type: 'json', value: storedValue(keys as Json) },
          ],
        }
      );

const key = { type: 'string' as const, description: 'u, enter, mod+k.' };

// A directional focus uses the saved split tree, not DOM geometry, so the
// terminal, keyboard and a replay make the same choice.
export function adjacentPane(
  state: WorkspaceState,
  direction: string
): string | null {
  const panes: {
    address: string;
    x: number;
    y: number;
    w: number;
    h: number;
  }[] = [];
  function walk(node: LayoutNode, x = 0, y = 0, w = 1, h = 1) {
    if (node.type === 'tabs') {
      const tab = node.children.find((child) => child.name === node.active);
      if (tab) walk(tab, x, y, w, h);
      return;
    }
    if (node.type !== 'split') {
      panes.push({ address: node.address, x, y, w, h });
      return;
    }
    const total = node.sizes.reduce((a, b) => a + b, 0);
    let offset = 0;
    node.children.forEach((child, i) => {
      const fraction = node.sizes[i] / total;
      if (node.direction === 'row')
        walk(child, x + w * offset, y, w * fraction, h);
      else walk(child, x, y + h * offset, w, h * fraction);
      offset += fraction;
    });
  }
  const layout = layoutOf(state.graph, state.view.scope);
  if (!layout) return null;
  walk(layout);
  const current = panes.find((p) => p.address === state.view.focus);
  if (!current) return panes[0]?.address ?? null;
  const horizontal = direction === 'left' || direction === 'right';
  const sign = direction === 'left' || direction === 'up' ? -1 : 1;
  const center = (p: typeof current) =>
    horizontal ? p.x + p.w / 2 : p.y + p.h / 2;
  const across = (p: typeof current) =>
    horizontal ? p.y + p.h / 2 : p.x + p.w / 2;
  return (
    panes
      .filter((p) => {
        const beyond = horizontal
          ? sign < 0
            ? p.x + p.w <= current.x + 1e-6
            : p.x >= current.x + current.w - 1e-6
          : sign < 0
            ? p.y + p.h <= current.y + 1e-6
            : p.y >= current.y + current.h - 1e-6;
        const overlap = horizontal
          ? Math.min(p.y + p.h, current.y + current.h) -
            Math.max(p.y, current.y)
          : Math.min(p.x + p.w, current.x + current.w) -
            Math.max(p.x, current.x);
        return beyond && overlap > 1e-6;
      })
      .sort((a, b) => {
        const score = (p: typeof current) =>
          Math.abs(center(p) - center(current)) +
          Math.abs(across(p) - across(current)) * 2;
        return score(a) - score(b);
      })[0]?.address ?? null
  );
}

export const workspaceKeyMode = (state: WorkspaceState) =>
  viewOf<{ mode: string }>(state, 'keys')?.mode === 'workspace';

export const keyCommands: CommandSpec[] = [
  {
    name: 'keys.mode',
    summary:
      'Enter workspace key mode (Ctrl+W), or return to pane keys (Escape).',
    mutates: true,
    positional: ['mode'],
    args: {
      properties: { mode: { type: 'string', enum: ['workspace', 'pane'] } },
      required: ['mode'],
    },
    run: (state, args) =>
      setAt(state, '/workspace/keys', shown('keys', { mode: args.mode })),
  },
  {
    name: 'keys.navigate',
    summary: 'Focus the pane to the left, right, up or down in the split tree.',
    mutates: true,
    positional: ['direction'],
    args: {
      properties: {
        direction: { type: 'string', enum: ['left', 'right', 'up', 'down'] },
      },
      required: ['direction'],
    },
    run: (state, args, ctx) => {
      const target = adjacentPane(state, args.direction);
      return target ? ctx.run(state, `focus ${JSON.stringify(target)}`) : state;
    },
  },
  {
    name: 'keys.bind',
    aliases: ['bind'],
    summary:
      'Make a key run a command, e.g. bind mod+j "split column terminal".',
    positional: ['key', 'command'],
    mutates: true,
    args: {
      properties: {
        key,
        command: { type: 'string', description: 'A terminal line, quoted.' },
      },
      required: ['key', 'command'],
    },
    run: (state, args, ctx) => {
      const word = String(args.command).trim().split(/\s+/)[0];
      if (!ctx.registry.get(word))
        throw new WorkspaceError(
          'unknown_command',
          `bind: unknown command "${word}".`
        );
      return withKeys(state, {
        ...keysOf(state.graph),
        [normalizeKey(args.key)]: String(args.command).trim(),
      });
    },
  },
  {
    name: 'keys.unbind',
    aliases: ['unbind'],
    summary: 'Remove what a key does.',
    positional: ['key'],
    mutates: true,
    args: { properties: { key }, required: ['key'] },
    complete: (_, state) =>
      Object.keys(keysOf(state.graph)).map((value) => ({ value })),
    run: (state, args) => {
      const { [normalizeKey(args.key)]: gone, ...rest } = keysOf(state.graph);
      if (gone === undefined)
        throw new WorkspaceError('not_found', `${args.key} is not bound.`);
      return withKeys(state, rest);
    },
  },
  {
    name: 'keys.reset',
    summary: 'Put the default keys back.',
    mutates: true,
    args: { properties: {} },
    run: (state) => withKeys(state, null),
  },
  {
    name: 'keys.list',
    aliases: ['keys'],
    summary: 'List the keys and the command each one runs.',
    mutates: false,
    args: { properties: {} },
    run: (state) => ({
      state,
      output:
        Object.entries(keysOf(state.graph))
          .map(([name, line]) => `${name.padEnd(14)}${line}`)
          .join('\n') || '(no keys)',
    }),
  },
];
