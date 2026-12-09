import type { CommandSpec, Suggestion } from './commands.ts';
import { HOME, isDir, isFile, listDir, readFile, resolvePath } from './fs.ts';
import {
  allPanes,
  followed,
  insertPane,
  insertTab,
  leaderOf,
  parentScope,
  setContext,
  tabsWith,
  targetable,
  WorkspaceError,
  type WorkspaceState,
} from './model.ts';

// Commands a plugin registers. They live under the plugin's own namespace
// (`ide.*`) and are pure like the core ones: `cd` only changes the pane's
// stored folder, and the pane shows the new folder on its next render.

export function cwdOf(state: WorkspaceState, target?: string | null): string {
  const at = target ?? state.view.focus;
  const pane = allPanes(state.graph).find((p) => p.address === at);
  // A follower is in its leader's folder, the one it shows.
  return (pane && followed(state, pane).context.cwd) || HOME;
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
      // In a follower the folder shown is its leader's, so that one changes.
      const pane = allPanes(state.graph).find(
        (p) => p.address === state.view.focus
      );
      const leader = pane && leaderOf(state, pane);
      return setContext(state, leader?.address ?? null, { cwd: target });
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
          description: 'Open in a new pane on this side, not as a tab.',
        },
        renderer: { type: 'string', enum: ['visual', 'terminal'] },
        pane: {
          type: 'string',
          format: 'address',
          description:
            'Pane to open it in. Default: the pane this one is linked to, else the target.',
        },
        preview: {
          type: 'boolean',
          description:
            'Open in a tab that the next preview takes the place of.',
        },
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
      const panes = allPanes(state.graph);
      const from = panes.find((pane) => pane.address === state.view.focus);
      // Only panes in the group on screen: focusing a hidden pane would send
      // the next commands to something the user cannot see.
      const here = panes.filter(
        (pane) => parentScope(pane.address) === state.view.scope
      );
      const keep = (current: WorkspaceState, address: string) =>
        args.preview
          ? current
          : setContext(current, address, { preview: undefined });
      const open = here.find(
        (pane) =>
          pane.kind === kind &&
          !pane.context.process &&
          (kind === 'explorer'
            ? pane.context.cwd
            : pane.context.resource?.id) === target
      );
      // Opening a file that is in a preview tab for good keeps the tab.
      if (open && !args.pane)
        return keep(
          { ...state, view: { ...state.view, focus: open.address } },
          open.address
        );
      const context = {
        ...(kind === 'explorer'
          ? { cwd: target }
          : { resource, cwd: url ? undefined : resolvePath(target, '..') }),
        ...(args.renderer ? { renderer: args.renderer } : {}),
        ...(args.preview ? { preview: true } : {}),
      };
      const pane = {
        kind,
        name:
          target.split('/').at(-1).replace(/\W+/g, '-').replace(/^-|-$/g, '') ||
          kind,
        context,
      };
      // Where it goes: the pane that was named, else the pane the opener is
      // linked to, else the workspace target. A folder is not a tab.
      const explicit = args.pane
        ? panes.find((p) => p.address === args.pane)
        : undefined;
      if (args.pane && !explicit)
        throw new WorkspaceError('not_found', `No pane at ${args.pane}.`);
      const to =
        explicit ??
        (kind === 'explorer' || args.side
          ? undefined
          : (here.find((p) => p.id === from?.context.linkTo) ??
            here.find((p) => p.id === state.view.target) ??
            // The target is in a group that is not on screen.
            (state.view.recent ?? [])
              .map((id) => here.find((p) => p.id === id))
              .find((p) => p && targetable(p))));
      if (!to) return insertPane(state, null, args.side ?? 'right', pane);
      // A pane with nothing in it, or a preview tab, is taken over. The
      // preview tab of the same tab group counts, whichever tab is shown.
      const taken = [to, ...tabsWith(state, to.address)].find(
        (p) =>
          p.kind === kind &&
          !p.context.process &&
          (p.context.preview || !p.context.resource)
      );
      if (taken) {
        const { preview: _, ...rest } = taken.context;
        return setContext(
          {
            ...state,
            view: {
              ...state.view,
              scope: parentScope(taken.address),
              focus: taken.address,
            },
          },
          taken.address,
          { ...rest, ...context, preview: args.preview ? true : undefined }
        );
      }
      return insertTab(state, to.address, pane);
    },
  },
];
