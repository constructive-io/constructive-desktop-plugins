import { checkTypes, type NodeDefinition, type TypeIssue } from '@fbp/spec';

import {
  type Command,
  type CommandContext,
  type CommandRegistry,
  type CommandSpec,
  type EffectContext,
  type WorkspaceServices,
  coreCommandsFor,
  createRegistry,
  type Executed,
  execute,
  withDefaults,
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
  shared,
  WorkspaceError,
  workspaceDefinitions,
  type WorkspaceState,
} from './model.ts';
import { bind, help, parseStatements } from './parse.ts';
import type { Statement } from './syntax.ts';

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
  // Runs a terminal line: one command, or several with ";" between them.
  // They run in order, each on what the one before left, and stop at the
  // first that fails.
  runLine(line: string, options?: { focus?: string; source?: string }): Result;
  // The same as dispatch or runLine, resolved once every async effect is
  // done. Abort the signal to tell an effect its result is no longer wanted.
  run(
    input: Command | string,
    options?: { focus?: string; source?: string; signal?: AbortSignal }
  ): Promise<Result>;
  services: WorkspaceServices;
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
    // What the host gives effects to work with, beyond history and saves.
    services?: Omit<WorkspaceServices, 'history' | 'saves'>;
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
      const parsed = parseStatements(line);
      if (parsed.ok === false)
        throw new WorkspaceError(parsed.error.code, parsed.error.message);
      return parsed.statements.reduce((before, statement) => {
        const bound = bind(statement, before, registry);
        if (bound.ok === false)
          throw new WorkspaceError(bound.error.code, bound.error.message);
        const result = execute(before, bound.command, ctx);
        if (result.ok === false)
          throw new WorkspaceError(
            result.error.code,
            `${line}: ${result.error.message}`
          );
        return result.state;
      }, current);
    },
  };

  function commit(changed: WorkspaceState) {
    const next = shared(state, settled(changed));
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

  function step(kind: 'undo' | 'redo') {
    const from = kind === 'undo' ? undo : redo;
    const to = kind === 'undo' ? redo : undo;
    const previous = from.pop();
    if (!previous) return false;
    to.push(snapshot(state));
    commit(snapshot(previous));
    return true;
  }
  const services: WorkspaceServices = {
    ...options.services,
    history: {
      canUndo: () => undo.length > 0,
      canRedo: () => redo.length > 0,
      undo: () => step('undo'),
      redo: () => step('redo'),
    },
    saves: {
      list: () => persistence.list(),
      save(name) {
        const saved = capture();
        persistence.save(name, JSON.stringify(saved.graph));
        kept = saved.graph;
      },
      load(name) {
        const json = persistence.load(name);
        if (!json) return false;
        undo.push(snapshot(state));
        redo = [];
        commit(snapshot(restored(JSON.parse(json))));
        kept = state.graph;
        return true;
      },
      changes,
      hash: () => hashOf(state.graph),
    },
  };

  const failed = (caught: unknown): Result => {
    const known = caught instanceof WorkspaceError;
    return {
      ok: false,
      state,
      error: {
        code: known ? caught.code : 'effect_failed',
        message: caught instanceof Error ? caught.message : String(caught),
      },
    };
  };

  // Runs the effect of a command. One that is done at once gives its result;
  // an async one gives a result that is `pending` until it is.
  function effect(
    spec: CommandSpec,
    command: Command,
    opts: { source?: string; signal?: AbortSignal }
  ): Result {
    const printed: string[] = [];
    const context: EffectContext = {
      registry,
      services,
      getState: () => state,
      dispatch: (next) => dispatch(next, { source: opts.source ?? 'effect' }),
      print: (text) => void printed.push(text),
      signal: opts.signal ?? new AbortController().signal,
    };
    const done = (text: string | void): Result => {
      const output = [...printed, ...(text ? [text] : [])].join('\n');
      return { ok: true, state, ...(output ? { output } : {}) };
    };
    try {
      const started = spec.effect(withDefaults(spec, command.args), context);
      if (!(started instanceof Promise)) return done(started);
      return { ok: true, state, pending: started.then(done, failed) };
    } catch (caught) {
      return failed(caught);
    }
  }

  function record(command: Command, result: Result, source: string) {
    log = [
      ...log,
      {
        command,
        ok: result.ok,
        source,
        output: result.ok === false ? result.error.message : result.output,
      },
    ].slice(-200);
    listeners.forEach((listener) => listener());
  }

  function dispatch(
    command: Command,
    opts: { focus?: string; source?: string; signal?: AbortSignal } = {}
  ): Result {
    const spec = registry.get(command.name);
    // A command typed in a pane acts on that pane unless it names a target.
    const before = opts.focus
      ? { ...state, view: { ...state.view, focus: opts.focus } }
      : state;
    let result = execute(before, command, ctx);
    let committed = false;
    if (result.ok && spec?.mutates && result.state !== before) {
      // Focus, navigation and what is shown are not worth an undo step:
      // only a change outside the workspace context is.
      const data = (path: string) =>
        path !== '/workspace' && !path.startsWith('/workspace/');
      const changes = changedPaths(state.graph, settled(result.state).graph);
      if (changes.some(data) || (spec.history === 'always' && changes.length)) {
        undo.push(snapshot(state));
        redo = [];
      }
      const was = state;
      commit(result.state);
      committed = state !== was;
    }
    if (result.ok && spec?.effect) {
      const printed = result.output;
      const merge = (after: Result): Result =>
        after.ok && printed
          ? {
              ...after,
              output: [printed, after.output].filter(Boolean).join('\n'),
            }
          : after;
      result = merge(effect(spec, command, opts));
      if (result.ok && result.pending)
        result = { ...result, pending: result.pending.then(merge) };
    }
    const logged = {
      name: spec?.name ?? command.name,
      args: command.args ?? {},
    };
    const source = opts.source ?? 'api';
    if (result.ok && result.pending) {
      // The log gets the line when the effect is done.
      const pending = result.pending.then((after) => {
        record(logged, after, source);
        return after;
      });
      return { ...result, pending };
    }
    log = [
      ...log,
      {
        command: logged,
        ok: result.ok,
        source,
        output: result.ok === false ? result.error.message : result.output,
      },
    ].slice(-200);
    // A commit told the listeners already; the log is new either way.
    if (!committed) listeners.forEach((listener) => listener());
    return result;
  }

  // Runs the statements from `at` on, one after the other. When one has an
  // async effect, the rest wait for it.
  function runStatements(
    statements: Statement[],
    opts: { focus?: string; source?: string; signal?: AbortSignal },
    at = 0,
    outputs: string[] = []
  ): Result {
    const refused = (result: Result & { ok: false }): Result =>
      outputs.length ? { ...result, output: outputs.join('\n') } : result;
    let rest = opts;
    for (let i = at; i < statements.length; i += 1) {
      const view = rest.focus
        ? { ...state.view, focus: rest.focus }
        : state.view;
      const bound = bind(statements[i], { ...state, view }, registry);
      if (bound.ok === false)
        return refused({ ok: false, state, error: bound.error });
      const focused = state.view.focus;
      const result = dispatch(bound.command, { source: 'terminal', ...rest });
      if (result.ok === false) return refused(result);
      // Once the script moves the focus, the commands after it act on the
      // pane it focused, not on the pane the line was typed in.
      if (state.view.focus !== focused) rest = { ...rest, focus: undefined };
      if (result.pending) {
        const after = rest;
        return {
          ok: true,
          state,
          pending: result.pending.then((done) => {
            if (done.ok === false) return refused(done);
            const printed = done.output ? [...outputs, done.output] : outputs;
            return settle(runStatements(statements, after, i + 1, printed));
          }),
        };
      }
      if (result.output) outputs.push(result.output);
    }
    return {
      ok: true,
      state,
      ...(outputs.length ? { output: outputs.join('\n') } : {}),
    };
  }

  const settle = async (result: Result): Promise<Result> =>
    result.ok && result.pending ? settle(await result.pending) : result;

  function runLine(
    line: string,
    opts: { focus?: string; source?: string; signal?: AbortSignal } = {}
  ): Result {
    const parsed = parseStatements(line);
    if (parsed.ok === false) return { ok: false, state, error: parsed.error };
    return runStatements(parsed.statements, opts);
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
    runLine,
    run: (input, opts = {}) =>
      settle(
        typeof input === 'string' ? runLine(input, opts) : dispatch(input, opts)
      ),
    services,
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
