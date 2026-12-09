import {
  ACTIVE,
  FOLLOW,
  insertTab,
  select,
  selectionOf,
  allPanes,
  closeNode,
  enter,
  focus,
  groupNode,
  insertPane,
  isPane,
  type Json,
  leaf,
  movePane,
  nodeAt,
  outline,
  pointed,
  paneKind,
  resizeSplit,
  setProp,
  setContext,
  toggleTerminal,
  up,
  WorkspaceError,
  type WorkspaceState,
} from './model.ts';
import { arg, defineCommand } from './define.ts';
import type { PaneDefinition } from './panes/panes.tsx';

// The canonical command: a name plus JSON arguments. Keys, the palette, the
// terminal line and saved scripts all produce this form and nothing else.
export type Command = { name: string; args?: Record<string, Json> };

// A JSON Schema subset, enough to validate arguments and to generate help and
// completion from one declaration.
export type ArgSchema = {
  // 'json' takes any value.
  type: 'string' | 'number' | 'boolean' | 'array' | 'object' | 'json';
  enum?: string[];
  items?: { type: 'string' | 'number' };
  description?: string;
  // 'address' is a pane path, 'resource' is written kind:id on a terminal line.
  format?: 'address' | 'resource' | 'path';
  // A one-letter flag on a terminal line: alias 'f' reads "-f".
  alias?: string;
  // The value when the argument is left out.
  default?: Json;
  // An array that, as the last bare argument, takes every word left.
  variadic?: boolean;
};
export type ArgsSchema = {
  properties: Record<string, ArgSchema>;
  required?: string[];
};

export type CommandContext = {
  registry: CommandRegistry;
  // Runs a terminal line against a state. Used by commands that are scripts.
  run(state: WorkspaceState, line: string): WorkspaceState;
};
export type CommandOutput = { state: WorkspaceState; output: string };

// What a host gives effects to work with: a file system, a database, an
// agent. The workspace adds `history` and `saves`. A host or an extension
// names its own with declaration merging:
//
//   declare module '@constructive-desktop/plugin-workspace/kit' {
//     interface WorkspaceServices { files: FileService }
//   }
export interface WorkspaceServices {
  history: {
    canUndo(): boolean;
    canRedo(): boolean;
    // False when there is nothing to undo or redo.
    undo(): boolean;
    redo(): boolean;
  };
  saves: {
    list(): string[];
    save(name: string): void;
    // False when nothing is saved under the name.
    load(name: string): boolean;
    // The paths of the nodes that changed since the last save or load.
    changes(): string[];
    hash(): string;
  };
}

// What the effect of a command works with. It reads the workspace as it is
// now, and changes it only by dispatching commands.
export type EffectContext = {
  registry: CommandRegistry;
  services: WorkspaceServices;
  getState(): WorkspaceState;
  dispatch(command: Command): Executed;
  // Adds a line to what the command prints, before it is done.
  print(text: string): void;
  // Aborted when whoever ran the command no longer wants the result.
  signal: AbortSignal;
};
// The text an effect prints, if any.
export type EffectOutput = string | void;
export type Suggestion = { value: string; detail?: string };

export type CommandSpec = {
  name: string;
  aliases?: string[];
  summary: string;
  args: ArgsSchema;
  positional?: string[];
  mutates: boolean;
  // File restores are undoable even when they only replace workspace context.
  history?: 'always';
  // What the command does outside the workspace, after `run`. May be async.
  effect?(
    args: Record<string, any>,
    ctx: EffectContext
  ): EffectOutput | Promise<EffectOutput>;
  paneKinds?: string[];
  run?(
    state: WorkspaceState,
    args: Record<string, any>,
    ctx: CommandContext
  ): WorkspaceState | CommandOutput;
  complete?(arg: string, state: WorkspaceState): Suggestion[];
};

export type CommandRegistry = {
  get(nameOrAlias: string): CommandSpec | undefined;
  list(): CommandSpec[];
  owner(spec: CommandSpec): string;
};

export function createRegistry(
  core: CommandSpec[],
  plugins: Record<string, CommandSpec[]> = {}
): CommandRegistry {
  const byWord = new Map<string, CommandSpec>();
  const owners = new Map<CommandSpec, string>();
  const add = (owner: string, spec: CommandSpec) => {
    if (owner !== 'core' && !spec.name.startsWith(`${owner}.`))
      throw new Error(
        `Plugin ${owner} may only register ${owner}.* commands, not ${spec.name}.`
      );
    for (const word of [spec.name, ...(spec.aliases ?? [])]) {
      if (byWord.has(word))
        throw new Error(`Command word "${word}" is registered twice.`);
      byWord.set(word, spec);
    }
    owners.set(spec, owner);
  };
  core.forEach((spec) => add('core', spec));
  for (const [id, specs] of Object.entries(plugins))
    specs.forEach((spec) => add(id, spec));
  return {
    get: (word) => byWord.get(word),
    list: () => [...owners.keys()],
    owner: (spec) => owners.get(spec) ?? 'core',
  };
}

export function validateArgs(
  spec: CommandSpec,
  args: Record<string, Json>
): string | null {
  for (const key of spec.args.required ?? [])
    if (args[key] === undefined) return `${spec.name}: "${key}" is required.`;
  for (const [key, value] of Object.entries(args)) {
    const schema = spec.args.properties[key];
    if (!schema) return `${spec.name}: unknown argument "${key}".`;
    const type = Array.isArray(value)
      ? 'array'
      : value === null
        ? 'null'
        : typeof value;
    if (schema.type === 'number' && !Number.isFinite(value))
      return `${spec.name}: "${key}" must be a number.`;
    if (schema.type !== 'json' && type !== schema.type)
      return `${spec.name}: "${key}" must be ${schema.type}, got ${type}.`;
    if (schema.enum && !schema.enum.includes(value as string))
      return `${spec.name}: "${key}" must be one of ${schema.enum.join(', ')}.`;
    if (
      schema.items &&
      (value as Json[]).some((item) => typeof item !== schema.items.type)
    )
      return `${spec.name}: "${key}" must list ${schema.items.type}s.`;
  }
  return null;
}

// Fills in the arguments that were left out and have a default.
export function withDefaults(
  spec: CommandSpec,
  args: Record<string, Json> = {}
): Record<string, Json> {
  const filled = { ...args };
  for (const [key, schema] of Object.entries(spec.args.properties))
    if (filled[key] === undefined && schema.default !== undefined)
      filled[key] = schema.default;
  return filled;
}

export type Executed =
  | {
      ok: true;
      state: WorkspaceState;
      output?: string;
      // Set while an async effect is still running: resolves when it is done.
      pending?: Promise<Executed>;
    }
  | {
      ok: false;
      state: WorkspaceState;
      error: { code: string; message: string };
      // What the commands of a script printed before the one that failed.
      output?: string;
    };

// Validates and runs one command. Never throws: a bad command returns the same
// state with an error.
export function execute(
  state: WorkspaceState,
  command: Command,
  ctx: CommandContext
): Executed {
  const spec = ctx.registry.get(command.name);
  const error = (code: string, message: string): Executed => ({
    ok: false,
    state,
    error: { code, message },
  });
  if (!spec)
    return error(
      'unknown_command',
      `Unknown command "${command.name}". Try "help".`
    );
  const args = withDefaults(spec, command.args);
  const invalid = validateArgs(spec, args);
  if (invalid) return error('invalid_args', invalid);
  if (!spec.run) return { ok: true, state };
  try {
    const result = spec.run(state, args, ctx);
    // The next command of a script reads the target and the active process.
    return 'graph' in result
      ? { ok: true, state: pointed(result) }
      : { ok: true, state: pointed(result.state), output: result.output };
  } catch (caught) {
    if (caught instanceof WorkspaceError)
      return error(caught.code, caught.message);
    throw caught;
  }
}

export const PANE_KINDS = [
  'explorer',
  'editor',
  'terminal',
  'preview',
  'chat',
  'changes',
  'log',
  'outline',
  'properties',
];
const SIDES = ['left', 'right', 'up', 'down'] as const;

const paneArgsFor = (kinds: string[]) => ({
  kind: arg
    .enum(kinds)
    .positional()
    .optional()
    .describe('What the pane shows.'),
  name: arg.string().optional().describe('Name of the pane in its group.'),
  cwd: arg.path().optional().describe('Folder the pane works in.'),
  resource: arg
    .resource()
    .optional()
    .describe('What the pane opens, as kind:id.'),
  renderer: arg
    .enum(['visual', 'terminal'])
    .optional()
    .describe('How the pane shows it.'),
  title: arg.string().optional(),
  follow: arg
    .string()
    .optional()
    .describe(
      'Show the process of another pane: "active", or the address of one pane.'
    ),
  link: arg
    .address()
    .optional()
    .describe('Pane that files opened from this one go to.'),
  targetable: arg
    .enum(['true', 'false'])
    .optional()
    .describe('Whether opened files may go in this pane.'),
});

// "active" is whichever process is in use; an address is that one pane's.
function processRef(state: WorkspaceState, leader: string): string {
  if (leader === 'active' || leaf(leader) === 'active') return ACTIVE;
  const pane = paneAt(state, leader);
  if (pane.context.process)
    throw new WorkspaceError(
      'invalid_target',
      `${pane.address} is a follower. Follow the pane it follows.`
    );
  return `${FOLLOW}${pane.id}`;
}

function paneAt(state: WorkspaceState, target: string | null | undefined) {
  const at = target ?? state.view.focus;
  const pane = allPanes(state.graph).find((p) => p.address === at);
  if (!pane) throw new WorkspaceError('not_found', `No pane at ${at}.`);
  return pane;
}

function newPane(
  kinds: string[],
  state: WorkspaceState,
  args: Record<string, any>,
  anchor?: string
) {
  const from = nodeAt(state.graph, anchor ?? state.view.focus ?? '');
  const context: Record<string, Json> = {};
  for (const key of ['cwd', 'resource', 'renderer', 'title'])
    if (args[key] !== undefined) context[key] = args[key];
  // A properties pane shows another pane's process, never its own.
  if (args.follow) context.process = processRef(state, args.follow);
  else if (args.kind === 'properties') context.process = ACTIVE;
  if (args.link) context.linkTo = paneAt(state, args.link).id;
  if (args.targetable) context.targetable = args.targetable === 'true';
  // A new pane is like the one beside it, unless that kind cannot be inserted.
  const like = from && isPane(from) ? paneKind(from) : 'terminal';
  return {
    kind: (args.kind as string) ?? (kinds.includes(like) ? like : 'terminal'),
    name: args.name as string | undefined,
    context,
  };
}

// The core commands, for the pane kinds this workspace has.
export function coreCommandsFor(
  kinds: string[],
  panes: Record<string, PaneDefinition> = {}
): CommandSpec[] {
  const initialize = (state: WorkspaceState) => {
    const pane = allPanes(state.graph).find(
      (p) => p.address === state.view.focus
    );
    return (pane && panes[pane.kind]?.initialize?.(state, pane)) ?? state;
  };
  const paneArgs = paneArgsFor(kinds);
  return [
    defineCommand({
      name: 'pane.insert',
      aliases: ['insert-pane', 'insert'],
      summary: 'Add a pane on one side of a pane.',
      args: {
        side: arg.enum(SIDES).positional().describe('Where the new pane goes.'),
        anchor: arg
          .address()
          .optional()
          .describe('Pane to insert beside. Default: the focused pane.'),
        ...paneArgs,
      },
      run: (state, args) =>
        initialize(
          insertPane(
            state,
            args.anchor,
            args.side,
            newPane(kinds, state, args, args.anchor)
          )
        ),
    }),
    defineCommand({
      name: 'pane.split',
      aliases: ['split'],
      summary:
        'Split a pane in two. The new pane goes right (row) or below (column).',
      args: {
        direction: arg
          .enum(['row', 'column'])
          .positional()
          .optional()
          .describe('Default: row.'),
        target: arg
          .address()
          .optional()
          .describe('Pane to split. Default: the focused pane.'),
        ...paneArgs,
      },
      run: (state, args) =>
        initialize(
          insertPane(
            state,
            args.target,
            args.direction === 'column' ? 'down' : 'right',
            newPane(kinds, state, args, args.target)
          )
        ),
    }),
    defineCommand({
      name: 'pane.close',
      aliases: ['close'],
      summary: 'Close a pane, a split or a group.',
      args: { target: arg.address().positional().optional() },
      run: (state, { target }) => closeNode(state, target),
    }),
    defineCommand({
      name: 'pane.move',
      aliases: ['move'],
      summary: 'Move a pane to one side of another pane.',
      args: {
        side: arg.enum(SIDES).positional(),
        anchor: arg.address().positional(),
        target: arg
          .address()
          .optional()
          .describe('Pane to move. Default: the focused pane.'),
      },
      run: (state, { target, anchor, side }) =>
        movePane(state, target, anchor, side),
    }),
    defineCommand({
      name: 'pane.resize',
      aliases: ['resize'],
      summary:
        'Set the relative sizes of a split, for example "resize /split1 1,3".',
      args: {
        split: arg.address().positional(),
        sizes: arg.array(arg.number()).positional(),
      },
      run: (state, { split, sizes }) => resizeSplit(state, split, sizes),
    }),
    defineCommand({
      name: 'node.set',
      aliases: ['set'],
      summary:
        'Set one prop of a pane or split, for example "set sizes 1,3 --target /split1" or "set cwd /workspace".',
      args: {
        prop: arg.string().positional(),
        value: arg.json().positional(),
        target: arg
          .address()
          .optional()
          .describe('Pane or split. Default: the focused pane.'),
      },
      run: (state, { target, prop, value }) =>
        setProp(state, target, prop, value),
    }),
    defineCommand({
      name: 'pane.focus',
      aliases: ['focus'],
      summary: 'Focus a pane by address, or "next" / "prev".',
      args: { target: arg.address().positional() },
      run: (state, { target }) => {
        const word = leaf(target);
        const step =
          (word === 'next' || word === 'prev') && !nodeAt(state.graph, target);
        return focus(state, step ? word : target);
      },
    }),
    defineCommand({
      name: 'pane.tab',
      aliases: ['tab'],
      summary: 'Add a pane as a tab in the place of another pane.',
      args: {
        target: arg
          .address()
          .optional()
          .describe('Pane to add a tab to. Default: the focused pane.'),
        ...paneArgs,
      },
      run: (state, args) =>
        initialize(
          insertTab(
            state,
            paneAt(state, args.target).address,
            newPane(kinds, state, args, args.target)
          )
        ),
    }),
    defineCommand({
      name: 'pane.follow',
      aliases: ['follow'],
      summary:
        'Make a pane show the folder, file and selection of the active process ("follow active") or of one pane ("follow /app-tsx").',
      args: {
        leader: arg
          .string()
          .positional()
          .default('active')
          .describe('"active", or the address of a pane. Default: active.'),
        target: arg
          .address()
          .optional()
          .describe('The follower. Default: the focused pane.'),
      },
      run: (state, { target, leader }) => {
        const pane = paneAt(state, target);
        const process = processRef(state, leader);
        if (process === `${FOLLOW}${pane.id}`)
          throw new WorkspaceError('same_pane', 'A pane cannot follow itself.');
        return setContext(state, pane.address, { process });
      },
    }),
    defineCommand({
      name: 'pane.unfollow',
      aliases: ['unfollow'],
      summary: 'Give a follower its own process again.',
      args: { target: arg.address().optional() },
      run: (state, { target }) =>
        setContext(state, paneAt(state, target).address, {
          process: undefined,
        }),
    }),
    defineCommand({
      name: 'pane.link',
      aliases: ['link'],
      summary:
        'Send the files opened from a pane to one pane, instead of the target.',
      args: {
        to: arg.address().positional().describe('Pane the files open in.'),
        target: arg
          .address()
          .optional()
          .describe('Pane that opens them. Default: the focused pane.'),
      },
      run: (state, args) => {
        const pane = paneAt(state, args.target);
        const to = paneAt(state, args.to);
        if (to.id === pane.id)
          throw new WorkspaceError(
            'same_pane',
            'A pane cannot link to itself.'
          );
        return setContext(state, pane.address, { linkTo: to.id });
      },
    }),
    defineCommand({
      name: 'pane.unlink',
      aliases: ['unlink'],
      summary: 'Send the files opened from a pane to the target again.',
      args: { target: arg.address().optional() },
      run: (state, { target }) =>
        setContext(state, paneAt(state, target).address, {
          linkTo: undefined,
        }),
    }),
    defineCommand({
      name: 'pane.pin',
      aliases: ['pin', 'keep'],
      summary: 'Keep a preview tab, so the next file opens beside it.',
      args: { target: arg.address().positional().optional() },
      run: (state, { target }) =>
        setContext(state, paneAt(state, target).address, {
          preview: undefined,
        }),
    }),
    defineCommand({
      name: 'pane.select',
      // "select" is the data plugin's word.
      aliases: ['select-files'],
      summary: "Set what is selected in a pane's process: file paths.",
      args: {
        paths: arg.array(arg.string()).positional().default([]),
        target: arg.address().optional(),
      },
      run: (state, { target, paths }) => select(state, target, paths),
    }),
    defineCommand({
      name: 'workspace.processes',
      aliases: ['ps'],
      summary:
        'List each pane as a process: what it shows, who follows it, where its files open.',
      mutates: false,
      run: (state) => {
        const panes = allPanes(state.graph);
        const name = (id?: string | null) =>
          panes.find((p) => p.id === id)?.address ?? 'nothing';
        const lines = panes.map((pane) => {
          const { process, linkTo, cwd, resource } = pane.context;
          const selection = selectionOf(state, pane);
          return [
            pane.id === state.view.active ? '*' : ' ',
            pane.address,
            process === ACTIVE
              ? `follows active (${name(state.view.active)})`
              : process
                ? `follows ${name(process.slice(FOLLOW.length))}`
                : [resource?.id, cwd && `cwd=${cwd}`].filter(Boolean).join(' '),
            !process && selection.length && `selected=${selection.join(',')}`,
            linkTo && `opens in ${name(linkTo)}`,
            pane.id === state.view.target && 'target',
          ]
            .filter(Boolean)
            .join('  ');
        });
        return { state, output: lines.join('\n') };
      },
    }),
    defineCommand({
      name: 'pane.setRenderer',
      aliases: ['renderer'],
      summary: 'Show the same pane as a visual view or as a terminal.',
      args: {
        renderer: arg.enum(['visual', 'terminal']).positional(),
        target: arg.address().optional(),
      },
      run: (state, { target, renderer }) =>
        setContext(state, target, { renderer }),
    }),
    defineCommand({
      name: 'pane.setTerminalMode',
      aliases: ['mode'],
      summary:
        'Set what a terminal pane accepts: workspace commands, or a shell.',
      args: {
        mode: arg.enum(['command', 'shell']).positional(),
        target: arg.address().optional(),
      },
      run: (state, { target, mode }) =>
        setContext(state, target, { terminalMode: mode }),
    }),
    defineCommand({
      name: 'pane.group',
      aliases: ['group'],
      summary: 'Put a pane or a split into a group you can enter.',
      args: {
        target: arg.address().positional().optional(),
        name: arg.string().optional(),
      },
      run: (state, { target, name }) => groupNode(state, target, name),
    }),
    defineCommand({
      name: 'nav.enter',
      aliases: ['enter'],
      summary: 'Go into a group (Enter).',
      args: { target: arg.address().positional().optional() },
      run: (state, { target }) => enter(state, target),
    }),
    defineCommand({
      name: 'nav.up',
      aliases: ['up'],
      summary: 'Go up to the parent group (U).',
      run: (state) => up(state),
    }),
    defineCommand({
      name: 'workspace.toggleTerminal',
      aliases: ['toggle-terminal'],
      summary: 'Open or close a terminal along the bottom (`).',
      run: (state) => toggleTerminal(state),
    }),
    defineCommand({
      name: 'workspace.panes',
      aliases: ['panes'],
      summary: 'List the panes of the current group.',
      mutates: false,
      run: (state) => ({
        state,
        output: outline(state.graph, state.view.scope).join('\n') || '(empty)',
      }),
    }),
    defineCommand({
      name: 'history.undo',
      aliases: ['undo'],
      summary: 'Undo the last change to the workspace.',
      effect(_, { services }) {
        if (!services.history.undo())
          throw new WorkspaceError('empty_history', 'Nothing to undo.');
      },
    }),
    defineCommand({
      name: 'history.redo',
      aliases: ['redo'],
      summary: 'Redo the change that undo took back.',
      effect(_, { services }) {
        if (!services.history.redo())
          throw new WorkspaceError('empty_history', 'Nothing to redo.');
      },
    }),
    defineCommand({
      name: 'workspace.save',
      aliases: ['save'],
      summary: 'Save this workspace under a name.',
      args: { name: arg.string().positional().default('default') },
      effect({ name }, { services }) {
        services.saves.save(name);
        return `Saved "${name}".`;
      },
    }),
    defineCommand({
      name: 'workspace.status',
      aliases: ['status'],
      summary: 'Show what changed since the workspace was saved or loaded.',
      effect(_, { services }) {
        const paths = services.saves.changes();
        return [
          `Workspace ${services.saves.hash().slice(0, 12)}.`,
          paths.length ? `Changed: ${paths.join(', ')}.` : 'Nothing changed.',
        ].join(' ');
      },
    }),
    defineCommand({
      name: 'workspace.load',
      aliases: ['load'],
      summary: 'Load a saved workspace.',
      args: {
        name: arg.string().positional().default('default'),
      },
      effect({ name }, { services }) {
        if (!services.saves.load(name))
          throw new WorkspaceError(
            'not_found',
            `No saved workspace "${name}".`
          );
        return `Loaded "${name}".`;
      },
    }),
  ];
}

export const coreCommands = coreCommandsFor(PANE_KINDS);
