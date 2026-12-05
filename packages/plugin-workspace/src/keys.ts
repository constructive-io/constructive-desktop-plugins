import { plainValue, storedValue } from '@fbp/spec';
import type { Graph } from '@fbp/types';

import type { CommandSpec } from './commands.ts';
import {
  FOLDER,
  type Json,
  setAt,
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

export const keyCommands: CommandSpec[] = [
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
