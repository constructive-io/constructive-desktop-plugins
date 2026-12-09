import type { CommandSpec, Suggestion } from './commands.ts';
import { HOME, isDir, isFile, listDir, readFile, resolvePath } from './fs.ts';
import {
  allPanes,
  contextOf,
  insertPane,
  nodeAt,
  parentScope,
  setContext,
  WorkspaceError,
  type WorkspaceState,
} from './model.ts';

// Commands a plugin registers. They live under the plugin's own namespace
// (`ide.*`) and are pure like the core ones: `cd` only changes the pane's
// stored folder, and the pane shows the new folder on its next render.

export function cwdOf(state: WorkspaceState, target?: string | null): string {
  const node = nodeAt(state.graph, target ?? state.view.focus ?? '');
  return (node && contextOf(node).cwd) || HOME;
}

const entries = (_arg: string, state: WorkspaceState): Suggestion[] =>
  listDir(cwdOf(state)).map((entry) => ({
    value: entry.dir ? `${entry.name}/` : entry.name,
    detail: entry.dir ? 'folder' : 'file',
  }));

const path = { type: 'string', format: 'path' } as const;

export const ideCommands: CommandSpec[] = [
  {
    name: 'ide.ls',
    aliases: ['ls'],
    summary: "List the files in the pane's folder.",
    positional: ['path'],
    mutates: false,
    args: { properties: { path } },
    complete: entries,
    run: (state, args) => {
      const target = resolvePath(cwdOf(state), args.path ?? '.');
      if (!isDir(target))
        throw new WorkspaceError('not_found', `ls: ${target} is not a folder.`);
      const output = listDir(target).map((entry) =>
        entry.dir ? `${entry.name}/` : entry.name
      );
      return { state, output: output.join('\n') };
    },
  },
  {
    name: 'ide.cd',
    aliases: ['cd'],
    summary: "Change the pane's folder. Each pane has its own.",
    positional: ['path'],
    mutates: true,
    args: { properties: { path } },
    complete: (arg, state) =>
      entries(arg, state).filter((entry) => entry.detail === 'folder'),
    run: (state, args) => {
      const target = resolvePath(cwdOf(state), args.path ?? HOME);
      if (!isDir(target))
        throw new WorkspaceError('not_found', `cd: ${target} is not a folder.`);
      return setContext(state, null, { cwd: target });
    },
  },
  {
    name: 'ide.pwd',
    aliases: ['pwd'],
    summary: "Print the pane's folder.",
    mutates: false,
    args: { properties: {} },
    run: (state) => ({ state, output: cwdOf(state) }),
  },
  {
    name: 'ide.cat',
    aliases: ['cat'],
    summary: 'Print a file.',
    positional: ['path'],
    mutates: false,
    args: { required: ['path'], properties: { path } },
    complete: entries,
    run: (state, args) => {
      const target = resolvePath(cwdOf(state), args.path);
      const text = readFile(target);
      if (text === undefined)
        throw new WorkspaceError('not_found', `cat: ${target} is not a file.`);
      return { state, output: text.trimEnd() };
    },
  },
  {
    name: 'ide.open',
    aliases: ['open'],
    summary:
      'Open a file in an editor, a folder in an explorer, or a URL in a preview.',
    positional: ['path'],
    mutates: true,
    args: {
      required: ['path'],
      properties: {
        path,
        side: {
          type: 'string',
          enum: ['left', 'right', 'up', 'down'],
          description: 'Default: right.',
        },
        renderer: { type: 'string', enum: ['visual', 'terminal'] },
      },
    },
    complete: entries,
    run: (state, args) => {
      const url = /^https?:\/\//.test(args.path);
      const target = url ? args.path : resolvePath(cwdOf(state), args.path);
      const kind = url
        ? 'preview'
        : isDir(target)
          ? 'explorer'
          : isFile(target)
            ? 'editor'
            : null;
      if (!kind)
        throw new WorkspaceError('not_found', `open: nothing at ${target}.`);
      const resource = { kind: url ? 'url' : 'file', id: target };
      // Only panes in the group on screen: focusing a hidden pane would send
      // the next commands to something the user cannot see.
      const open = allPanes(state.graph).find(
        (pane) =>
          parentScope(pane.address) === state.view.scope &&
          pane.kind === kind &&
          (kind === 'explorer'
            ? pane.context.cwd
            : pane.context.resource?.id) === target
      );
      if (open)
        return { ...state, view: { ...state.view, focus: open.address } };
      const context =
        kind === 'explorer'
          ? { cwd: target }
          : { resource, cwd: url ? undefined : resolvePath(target, '..') };
      return insertPane(state, null, args.side ?? 'right', {
        kind,
        name:
          target.split('/').at(-1).replace(/\W+/g, '-').replace(/^-|-$/g, '') ||
          kind,
        context: {
          ...context,
          ...(args.renderer ? { renderer: args.renderer } : {}),
        },
      });
    },
  },
];
