import { checkTypes, type NodeDefinition, type TypeIssue } from '@fbp/spec';

import {
  type Command,
  type CommandContext,
  type CommandRegistry,
  type CommandSpec,
  coreCommandsFor,
  createRegistry,
  type Executed,
  execute,
  PANE_KINDS,
} from './commands.ts';
import type { Selected, WorkspaceExtension } from './extension.ts';
import { changedPaths, hashOf } from './hash.ts';
import { ideCommands } from './ide-commands.ts';
import { keyCommands } from './keys.ts';
import { type Layout, layoutCommandFor, LAYOUTS } from './layouts.ts';
import {
  emptyState,
  nodeAt,
  restored,
  setAt,
  settled,
  WorkspaceError,
  workspaceDefinitions,
  type WorkspaceState,
} from './model.ts';
import { help, parseLine } from './parse.ts';

// Where a saved workspace goes. The store only sees names and JSON text, so a
// browser store, a file or the database can sit behind it.
export type WorkspacePersistence = {
  save(name: string, json: string): void;
  load(name: string): string | null;
  list(): string[];
};

export function memoryPersistence(): WorkspacePersistence {
  const saved = new Map<string, string>();
  return {
    save: (name, json) => void saved.set(name, json),
    load: (name) => saved.get(name) ?? null,
    list: () => [...saved.keys()],
  };
}

export type LogEntry = {
  command: Command;
  ok: boolean;
  source: string;
  // What the command printed, or why it was refused.
  output?: string;
};
export type Result = Executed;

export type WorkspaceStore = {
  registry: CommandRegistry;
  layouts: Record<string, Layout>;
  getSnapshot(): WorkspaceState;
  subscribe(listener: () => void): () => void;
  // Flush live pane state through commands before a persisted snapshot.
  beforeCapture(listener: () => void): () => void;
  capture(): WorkspaceState;
  dispatch(
    command: Command,
    options?: { focus?: string; source?: string }
  ): Result;
  runLine(line: string, options?: { focus?: string; source?: string }): Result;
  canUndo(): boolean;
  canRedo(): boolean;
  log(): readonly LogEntry[];
  selection(): Selected | null;
  // Every type a node of the workspace can be of: Workspace's own, a pane
  // type for each kind of pane, and the ones the extensions bring.
  definitions(): NodeDefinition[];
  // What is wrong with the types of the workspace: a node of a type nothing
  // defines, or a type defined twice. Empty when nothing is.
  issues(): TypeIssue[];
  // The content hash of the workspace, or of the node at a path.
  hash(path?: string): string;
  // The paths of the nodes that changed since the last save or load.
  changes(): string[];
  saved(): string[];
};

const helpCommand = {
  name: 'help',
  summary: 'List the commands, or explain one.',
  positional: ['command'],
  mutates: false,
  args: { properties: { command: { type: 'string' as const } } },
  run: (
    state: WorkspaceState,
    args: Record<string, any>,
    ctx: CommandContext
  ) => ({
    state,
    output: help(ctx.registry, args.command),
  }),
};

// The built-in layouts plus the ones extensions add.
export function layoutsWith(
  extensions: WorkspaceExtension[] = []
): Record<string, Layout> {
  const layouts = { ...LAYOUTS };
  for (const extension of extensions)
    for (const [name, layout] of Object.entries(extension.layouts ?? {})) {
      if (layouts[name])
        throw new Error(`Layout "${name}" is registered twice.`);
      layouts[name] = layout;
    }
  return layouts;
}

export function createRegistryWithPlugins(
  extensions: WorkspaceExtension[] = []
): CommandRegistry {
  const kinds = [...PANE_KINDS];
  const panes = Object.assign(
    {},
    ...extensions.map((extension) => extension.panes)
  );
  const plugins: Record<string, CommandSpec[]> = { ide: ideCommands };
  for (const extension of extensions) {
    if (plugins[extension.id])
      throw new Error(`Extension "${extension.id}" is registered twice.`);
    for (const [kind, pane] of Object.entries(extension.panes ?? {})) {
      if (!kind.startsWith(`${extension.id}.`))
        throw new Error(
          `Extension ${extension.id} may only add ${extension.id}.* panes, not ${kind}.`
        );
      if (!pane.single) kinds.push(kind);
    }
    plugins[extension.id] = extension.commands ?? [];
  }
  return createRegistry(
    [
      ...coreCommandsFor(kinds, panes),
      ...keyCommands,
      layoutCommandFor(layoutsWith(extensions)),
      helpCommand,
    ],
    plugins
  );
}

export function createWorkspaceStore(
  options: {
    persistence?: WorkspacePersistence;
    registry?: CommandRegistry;
    extensions?: WorkspaceExtension[];
    initial?: WorkspaceState;
  } = {}
): WorkspaceStore {
  const registry =
    options.registry ?? createRegistryWithPlugins(options.extensions);
  const persistence = options.persistence ?? memoryPersistence();
  const transient = (options.extensions ?? []).flatMap(
    (e) => e.transient ?? []
  );
  if (transient.some((path) => !path.startsWith('/workspace/')))
    throw new Error('Transient state must be under /workspace/.');
  function snapshot(state: WorkspaceState) {
    return settled(
      transient.reduce(
        (next, path) =>
          nodeAt(next.graph, path) ? setAt(next, path, null) : next,
        state
      )
    );
  }
  let state = snapshot(settled(options.initial ?? emptyState()));
  let undo: WorkspaceState[] = [];
  let redo: WorkspaceState[] = [];
  let log: LogEntry[] = [];
  const listeners = new Set<() => void>();
  const captures = new Set<() => void>();
  function capture() {
    captures.forEach((flush) => flush());
    return snapshot(state);
  }

  const ctx: CommandContext = {
    registry,
    run(current, line) {
      const parsed = parseLine(line, current, registry);
      if (parsed.ok === false)
        throw new WorkspaceError(parsed.error.code, parsed.error.message);
      const result = execute(current, parsed.command, ctx);
      if (result.ok === false)
        throw new WorkspaceError(
          result.error.code,
          `${line}: ${result.error.message}`
        );
      return result.state;
    },
  };

  function commit(changed: WorkspaceState) {
    const next = settled(changed);
    if (next === state) return;
    state = next;
    listeners.forEach((listener) => listener());
  }

  const definitions = () => [
    ...workspaceDefinitions([
      ...PANE_KINDS,
      ...(options.extensions ?? []).flatMap((extension) =>
        Object.keys(extension.panes ?? {})
      ),
    ]),
    ...(options.extensions ?? []).flatMap(
      (extension) => extension.definitions?.() ?? []
    ),
  ];

  // The graph as it was last saved or loaded, to tell what changed since.
  let kept = state.graph;
  const changes = () => changedPaths(kept, state.graph);

  function effect(kind: string, command: Command): Result {
    const name = (command.args?.name as string) ?? 'default';
    if (kind === 'undo' || kind === 'redo') {
      const from = kind === 'undo' ? undo : redo;
      const to = kind === 'undo' ? redo : undo;
      const previous = from.pop();
      if (!previous)
        return {
          ok: false,
          state,
          error: { code: 'empty_history', message: `Nothing to ${kind}.` },
        };
      to.push(snapshot(state));
      commit(snapshot(previous));
      return { ok: true, state };
    }
    if (kind === 'status') {
      const paths = changes();
      return {
        ok: true,
        state,
        output: [
          `Workspace ${hashOf(state.graph).slice(0, 12)}.`,
          paths.length ? `Changed: ${paths.join(', ')}.` : 'Nothing changed.',
        ].join(' '),
      };
    }
    if (kind === 'save') {
      const saved = capture();
      persistence.save(name, JSON.stringify(saved.graph));
      kept = saved.graph;
      return { ok: true, state, output: `Saved "${name}".` };
    }
    const json = persistence.load(name);
    if (!json)
      return {
        ok: false,
        state,
        error: { code: 'not_found', message: `No saved workspace "${name}".` },
      };
    undo.push(snapshot(state));
    redo = [];
    commit(snapshot(restored(JSON.parse(json))));
    kept = state.graph;
    return { ok: true, state, output: `Loaded "${name}".` };
  }

  function dispatch(
    command: Command,
    opts: { focus?: string; source?: string } = {}
  ): Result {
    const spec = registry.get(command.name);
    // A command typed in a pane acts on that pane unless it names a target.
    const before = opts.focus
      ? { ...state, view: { ...state.view, focus: opts.focus } }
      : state;
    let result = execute(before, command, ctx);
    if (result.ok && spec?.effect) result = effect(spec.effect, command);
    else if (result.ok && spec?.mutates && result.state !== before) {
      // Focus, navigation and what is shown are not worth an undo step:
      // only a change outside the workspace context is.
      const data = (path: string) =>
        path !== '/workspace' && !path.startsWith('/workspace/');
      const changes = changedPaths(state.graph, settled(result.state).graph);
      if (changes.some(data) || (spec.history === 'always' && changes.length)) {
        undo.push(snapshot(state));
        redo = [];
      }
      commit(result.state);
    }
    log = [
      ...log,
      {
        command: { name: spec?.name ?? command.name, args: command.args ?? {} },
        ok: result.ok,
        source: opts.source ?? 'api',
        output: result.ok === false ? result.error.message : result.output,
      },
    ].slice(-200);
    if (result.ok === false || !spec?.mutates)
      listeners.forEach((listener) => listener());
    return result;
  }

  return {
    registry,
    layouts: layoutsWith(options.extensions),
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    beforeCapture(listener) {
      captures.add(listener);
      return () => captures.delete(listener);
    },
    capture,
    dispatch,
    runLine(line, opts = {}) {
      const view = opts.focus
        ? { ...state.view, focus: opts.focus }
        : state.view;
      const parsed = parseLine(line, { ...state, view }, registry);
      if (parsed.ok === false) return { ok: false, state, error: parsed.error };
      return dispatch(parsed.command, { source: 'terminal', ...opts });
    },
    canUndo: () => undo.length > 0,
    canRedo: () => redo.length > 0,
    log: () => log,
    selection() {
      for (const extension of options.extensions ?? []) {
        const selected = extension.selection?.(state);
        if (selected) return selected;
      }
      return null;
    },
    saved: () => persistence.list(),
    definitions,
    issues: () => checkTypes(state.graph, { definitions: definitions() }),
    hash: (path = '/') =>
      hashOf(path === '/' ? state.graph : nodeAt(state.graph, path)),
    changes,
  };
}
