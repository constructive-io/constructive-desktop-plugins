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
  // Handled by the store, not by `run`: history and persistence.
  effect?: 'undo' | 'redo' | 'save' | 'load' | 'status';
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

export type Executed =
  | { ok: true; state: WorkspaceState; output?: string }
  | {
      ok: false;
      state: WorkspaceState;
      error: { code: string; message: string };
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
  const args = command.args ?? {};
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
const address: ArgSchema = { type: 'string', format: 'address' };
const SIDES = ['left', 'right', 'up', 'down'];

const paneArgsFor = (kinds: string[]): Record<string, ArgSchema> => ({
  kind: {
    type: 'string',
    enum: kinds,
    description: 'What the pane shows.',
  },
  name: { type: 'string', description: 'Name of the pane in its group.' },
  cwd: {
    type: 'string',
    format: 'path',
    description: 'Folder the pane works in.',
  },
  resource: {
    type: 'object',
    format: 'resource',
    description: 'What the pane opens, as kind:id.',
  },
  renderer: {
    type: 'string',
    enum: ['visual', 'terminal'],
    description: 'How the pane shows it.',
  },
  title: { type: 'string' },
  follow: {
    type: 'string',
    description:
      'Show the process of another pane: "active", or the address of one pane.',
  },
  link: {
    ...address,
    description: 'Pane that files opened from this one go to.',
  },
  targetable: {
    type: 'string',
    enum: ['true', 'false'],
    description: 'Whether opened files may go in this pane.',
  },
});

// "active" is whichever process is in use; an address is that one pane's.
function processRef(state: WorkspaceState, leader: string): string {
  if (leader === 'active' || leaf(leader) === 'active') return ACTIVE;
  return `${FOLLOW}${paneAt(state, leader).id}`;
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
    {
      name: 'pane.insert',
      aliases: ['insert-pane', 'insert'],
      summary: 'Add a pane on one side of a pane.',
      positional: ['side', 'kind'],
      mutates: true,
      args: {
        required: ['side'],
        properties: {
          side: {
            type: 'string',
            enum: SIDES,
            description: 'Where the new pane goes.',
          },
          anchor: {
            ...address,
            description: 'Pane to insert beside. Default: the focused pane.',
          },
          ...paneArgs,
        },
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
    },
    {
      name: 'pane.split',
      aliases: ['split'],
      summary:
        'Split a pane in two. The new pane goes right (row) or below (column).',
      positional: ['direction', 'kind'],
      mutates: true,
      args: {
        properties: {
          direction: {
            type: 'string',
            enum: ['row', 'column'],
            description: 'Default: row.',
          },
          target: {
            ...address,
            description: 'Pane to split. Default: the focused pane.',
          },
          ...paneArgs,
        },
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
    },
    {
      name: 'pane.close',
      aliases: ['close'],
      summary: 'Close a pane, a split or a group.',
      positional: ['target'],
      mutates: true,
      args: { properties: { target: address } },
      run: (state, args) => closeNode(state, args.target),
    },
    {
      name: 'pane.move',
      aliases: ['move'],
      summary: 'Move a pane to one side of another pane.',
      positional: ['side', 'anchor'],
      mutates: true,
      args: {
        required: ['side', 'anchor'],
        properties: {
          side: { type: 'string', enum: SIDES },
          anchor: address,
          target: {
            ...address,
            description: 'Pane to move. Default: the focused pane.',
          },
        },
      },
      run: (state, args) =>
        movePane(state, args.target, args.anchor, args.side),
    },
    {
      name: 'pane.resize',
      aliases: ['resize'],
      summary:
        'Set the relative sizes of a split, for example "resize /split1 1,3".',
      positional: ['split', 'sizes'],
      mutates: true,
      args: {
        required: ['split', 'sizes'],
        properties: {
          split: address,
          sizes: { type: 'array', items: { type: 'number' } },
        },
      },
      run: (state, args) => resizeSplit(state, args.split, args.sizes),
    },
    {
      name: 'node.set',
      aliases: ['set'],
      summary:
        'Set one prop of a pane or split, for example "set sizes 1,3 --target /split1" or "set cwd /workspace".',
      positional: ['prop', 'value'],
      mutates: true,
      args: {
        required: ['prop', 'value'],
        properties: {
          prop: { type: 'string' },
          value: { type: 'json' },
          target: {
            ...address,
            description: 'Pane or split. Default: the focused pane.',
          },
        },
      },
      run: (state, args) => setProp(state, args.target, args.prop, args.value),
    },
    {
      name: 'pane.focus',
      aliases: ['focus'],
      summary: 'Focus a pane by address, or "next" / "prev".',
      positional: ['target'],
      mutates: true,
      args: { required: ['target'], properties: { target: address } },
      run: (state, args) => {
        const word = leaf(args.target);
        const step =
          (word === 'next' || word === 'prev') &&
          !nodeAt(state.graph, args.target);
        return focus(state, step ? word : args.target);
      },
    },
    {
      name: 'pane.tab',
      aliases: ['tab'],
      summary: 'Add a pane as a tab in the place of another pane.',
      positional: ['kind'],
      mutates: true,
      args: {
        properties: {
          target: {
            ...address,
            description: 'Pane to add a tab to. Default: the focused pane.',
          },
          ...paneArgs,
        },
      },
      run: (state, args) =>
        initialize(
          insertTab(
            state,
            paneAt(state, args.target).address,
            newPane(kinds, state, args, args.target)
          )
        ),
    },
    {
      name: 'pane.follow',
      aliases: ['follow'],
      summary:
        'Make a pane show the folder, file and selection of the active process ("follow active") or of one pane ("follow /app-tsx").',
      positional: ['leader'],
      mutates: true,
      args: {
        properties: {
          leader: {
            type: 'string',
            description: '"active", or the address of a pane. Default: active.',
          },
          target: {
            ...address,
            description: 'The follower. Default: the focused pane.',
          },
        },
      },
      run: (state, args) => {
        const pane = paneAt(state, args.target);
        const process = processRef(state, args.leader ?? 'active');
        if (process === `${FOLLOW}${pane.id}`)
          throw new WorkspaceError('same_pane', 'A pane cannot follow itself.');
        const leader = allPanes(state.graph).find(
          (p) => `${FOLLOW}${p.id}` === process
        );
        if (leader?.context.process)
          throw new WorkspaceError(
            'invalid_target',
            `${leader.address} is a follower. Follow the pane it follows.`
          );
        return setContext(state, pane.address, { process });
      },
    },
    {
      name: 'pane.unfollow',
      aliases: ['unfollow'],
      summary: 'Give a follower its own process again.',
      mutates: true,
      args: { properties: { target: address } },
      run: (state, args) =>
        setContext(state, paneAt(state, args.target).address, {
          process: undefined,
        }),
    },
    {
      name: 'pane.link',
      aliases: ['link'],
      summary:
        'Send the files opened from a pane to one pane, instead of the target.',
      positional: ['to'],
      mutates: true,
      args: {
        required: ['to'],
        properties: {
          to: { ...address, description: 'Pane the files open in.' },
          target: {
            ...address,
            description: 'Pane that opens them. Default: the focused pane.',
          },
        },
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
    },
    {
      name: 'pane.unlink',
      aliases: ['unlink'],
      summary: 'Send the files opened from a pane to the target again.',
      mutates: true,
      args: { properties: { target: address } },
      run: (state, args) =>
        setContext(state, paneAt(state, args.target).address, {
          linkTo: undefined,
        }),
    },
    {
      name: 'pane.pin',
      aliases: ['pin', 'keep'],
      summary: 'Keep a preview tab, so the next file opens beside it.',
      positional: ['target'],
      mutates: true,
      args: { properties: { target: address } },
      run: (state, args) =>
        setContext(state, paneAt(state, args.target).address, {
          preview: undefined,
        }),
    },
    {
      name: 'pane.select',
      // "select" is the data plugin's word.
      aliases: ['select-files'],
      summary: "Set what is selected in a pane's process: file paths.",
      positional: ['paths'],
      mutates: true,
      args: {
        properties: {
          paths: { type: 'array', items: { type: 'string' } },
          target: address,
        },
      },
      run: (state, args) => select(state, args.target, args.paths ?? []),
    },
    {
      name: 'workspace.processes',
      aliases: ['ps'],
      summary:
        'List each pane as a process: what it shows, who follows it, where its files open.',
      mutates: false,
      args: { properties: {} },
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
    },
    {
      name: 'pane.setRenderer',
      aliases: ['renderer'],
      summary: 'Show the same pane as a visual view or as a terminal.',
      positional: ['renderer'],
      mutates: true,
      args: {
        required: ['renderer'],
        properties: {
          renderer: { type: 'string', enum: ['visual', 'terminal'] },
          target: address,
        },
      },
      run: (state, args) =>
        setContext(state, args.target, { renderer: args.renderer }),
    },
    {
      name: 'pane.setTerminalMode',
      aliases: ['mode'],
      summary:
        'Set what a terminal pane accepts: workspace commands, or a shell.',
      positional: ['mode'],
      mutates: true,
      args: {
        required: ['mode'],
        properties: {
          mode: { type: 'string', enum: ['command', 'shell'] },
          target: address,
        },
      },
      run: (state, args) =>
        setContext(state, args.target, { terminalMode: args.mode }),
    },
    {
      name: 'pane.group',
      aliases: ['group'],
      summary: 'Put a pane or a split into a group you can enter.',
      positional: ['target'],
      mutates: true,
      args: { properties: { target: address, name: { type: 'string' } } },
      run: (state, args) => groupNode(state, args.target, args.name),
    },
    {
      name: 'nav.enter',
      aliases: ['enter'],
      summary: 'Go into a group (Enter).',
      positional: ['target'],
      mutates: true,
      args: { properties: { target: address } },
      run: (state, args) => enter(state, args.target),
    },
    {
      name: 'nav.up',
      aliases: ['up'],
      summary: 'Go up to the parent group (U).',
      mutates: true,
      args: { properties: {} },
      run: (state) => up(state),
    },
    {
      name: 'workspace.toggleTerminal',
      aliases: ['toggle-terminal'],
      summary: 'Open or close a terminal along the bottom (`).',
      mutates: true,
      args: { properties: {} },
      run: (state) => toggleTerminal(state),
    },
    {
      name: 'workspace.panes',
      aliases: ['panes'],
      summary: 'List the panes of the current group.',
      mutates: false,
      args: { properties: {} },
      run: (state) => ({
        state,
        output: outline(state.graph, state.view.scope).join('\n') || '(empty)',
      }),
    },
    {
      name: 'history.undo',
      aliases: ['undo'],
      summary: 'Undo the last change to the workspace.',
      mutates: false,
      effect: 'undo',
      args: { properties: {} },
    },
    {
      name: 'history.redo',
      aliases: ['redo'],
      summary: 'Redo the change that undo took back.',
      mutates: false,
      effect: 'redo',
      args: { properties: {} },
    },
    {
      name: 'workspace.save',
      aliases: ['save'],
      summary: 'Save this workspace under a name.',
      positional: ['name'],
      mutates: false,
      effect: 'save',
      args: { properties: { name: { type: 'string' } } },
    },
    {
      name: 'workspace.status',
      aliases: ['status'],
      summary: 'Show what changed since the workspace was saved or loaded.',
      mutates: false,
      effect: 'status',
      args: { properties: {} },
    },
    {
      name: 'workspace.load',
      aliases: ['load'],
      summary: 'Load a saved workspace.',
      positional: ['name'],
      mutates: true,
      effect: 'load',
      args: { properties: { name: { type: 'string' } } },
    },
  ];
}

export const coreCommands = coreCommandsFor(PANE_KINDS);
