import type {
  ArgSchema,
  Command,
  CommandContext,
  CommandOutput,
  CommandSpec,
  EffectContext,
  EffectOutput,
  Suggestion,
} from './commands.ts';
import type { Json, ResourceRef, WorkspaceState } from './model.ts';

// One declaration of a command gives its runtime schema (help, completion,
// validation, the terminal syntax) and its TypeScript types (the arguments
// its handler gets, and what a caller may pass).
//
//   export const insert = defineCommand({
//     name: 'pane.insert',
//     aliases: ['insert'],
//     summary: 'Add a pane on one side of a pane.',
//     args: {
//       side: arg.enum(['left', 'right', 'up', 'down']).positional(),
//       kind: arg.string().positional().optional(),
//     },
//     run: (state, { side, kind }) => ...,   // side: 'left' | 'right' | ...
//   });
//
//   store.dispatch(insert({ side: 'right' }));   // checked by the compiler

type Completer = (state: WorkspaceState) => Suggestion[];

// `Value` is what the handler gets. `Presence` says whether a caller must
// give it and whether the handler always has it.
type Presence = 'required' | 'optional' | 'defaulted';

export class Arg<Value, P extends Presence = 'required'> {
  // Only for the compiler: keeps Value and P part of the type.
  declare readonly __value: Value;
  declare readonly __presence: P;

  readonly schema: ArgSchema;
  readonly presence: Presence;
  readonly isPositional: boolean;
  readonly completer?: Completer;

  constructor(
    schema: ArgSchema,
    presence: Presence = 'required',
    isPositional = false,
    completer?: Completer
  ) {
    this.schema = schema;
    this.presence = presence;
    this.isPositional = isPositional;
    this.completer = completer;
  }

  private with(schema: Partial<ArgSchema>): Arg<Value, P> {
    return new Arg(
      { ...this.schema, ...schema },
      this.presence,
      this.isPositional,
      this.completer
    );
  }

  // May be left out. The handler then gets undefined.
  optional(): Arg<Value, 'optional'> {
    return new Arg(this.schema, 'optional', this.isPositional, this.completer);
  }

  // May be left out. The handler then gets this value.
  default(value: Value & Json): Arg<Value, 'defaulted'> {
    return new Arg(
      { ...this.schema, default: value },
      'defaulted',
      this.isPositional,
      this.completer
    );
  }

  // On a terminal line it is written bare, in the order the arguments are
  // declared, as well as with its flag.
  positional(): Arg<Value, P> {
    return new Arg(this.schema, this.presence, true, this.completer);
  }

  // A one-letter flag for the terminal line: alias('f') reads "-f".
  alias(letter: string): Arg<Value, P> {
    if (!/^[a-zA-Z]$/.test(letter))
      throw new Error(`An alias is one letter, not "${letter}".`);
    return this.with({ alias: letter });
  }

  describe(description: string): Arg<Value, P> {
    return this.with({ description });
  }

  // What Tab offers for this argument.
  complete(completer: Completer): Arg<Value, P> {
    return new Arg(this.schema, this.presence, this.isPositional, completer);
  }
}

// An array that, written bare on a terminal line, takes every word left.
export class ArrayArg<Item, P extends Presence = 'required'> extends Arg<
  Item[],
  P
> {
  variadic(): Arg<Item[], P> {
    return new Arg(
      { ...this.schema, variadic: true },
      this.presence,
      true,
      this.completer
    );
  }
}

export const arg = {
  string: () => new Arg<string>({ type: 'string' }),
  number: () => new Arg<number>({ type: 'number' }),
  // On a terminal line: --flag, --no-flag or --flag=false.
  boolean: () => new Arg<boolean>({ type: 'boolean' }),
  // One of a list of words. A literal list gives a union type.
  enum: <const Values extends readonly string[]>(values: Values) =>
    new Arg<Values[number]>({ type: 'string', enum: [...values] }),
  array: <Item extends string | number>(item: Arg<Item>) =>
    new ArrayArg<Item>({
      type: 'array',
      items: { type: item.schema.type as 'string' | 'number' },
    }),
  // Any JSON value. A terminal line gives it as text.
  json: () => new Arg<Json>({ type: 'json' }),
  object: <Shape extends { [key: string]: Json } = { [key: string]: Json }>() =>
    new Arg<Shape>({ type: 'object' }),
  // The address of a pane, a split or a group. A bare name on a terminal
  // line is read in the group on screen.
  address: () => new Arg<string>({ type: 'string', format: 'address' }),
  // A file or a folder.
  path: () => new Arg<string>({ type: 'string', format: 'path' }),
  // What a pane opens, written kind:id on a terminal line.
  resource: () => new Arg<ResourceRef>({ type: 'object', format: 'resource' }),
};

export type ArgShape = Record<string, Arg<any, Presence>>;

type Simplify<T> = { [K in keyof T]: T[K] } & {};
type KeysWith<Shape extends ArgShape, P extends Presence> = {
  [K in keyof Shape]: Shape[K] extends Arg<any, infer Q>
    ? Q extends P
      ? K
      : never
    : never;
}[keyof Shape];
type ValueOf<A> = A extends Arg<infer Value, any> ? Value : never;

// The arguments the handler gets: defaults are filled in.
export type ArgsOf<Shape extends ArgShape> = Simplify<
  {
    [K in KeysWith<Shape, 'required' | 'defaulted'>]: ValueOf<Shape[K]>;
  } & { [K in KeysWith<Shape, 'optional'>]?: ValueOf<Shape[K]> }
>;

// The arguments a caller passes: defaults may be left out.
export type InputOf<Shape extends ArgShape> = Simplify<
  { [K in KeysWith<Shape, 'required'>]: ValueOf<Shape[K]> } & {
    [K in KeysWith<Shape, 'optional' | 'defaulted'>]?: ValueOf<Shape[K]>;
  }
>;

export type CommandDefinition<Shape extends ArgShape> = {
  // Core commands are named freely; an extension's are `<extension id>.*`.
  name: string;
  // Extra words for the terminal line.
  aliases?: string[];
  summary: string;
  args?: Shape;
  // Whether `run` may change the workspace. Default: true when there is a
  // `run`, so a command that only prints sets it to false.
  mutates?: boolean;
  // Make every change an undo step, even one only to what is shown.
  history?: 'always';
  // Limit the command to some kinds of pane.
  paneKinds?: string[];
  // The change to the workspace: pure and synchronous, so it can be undone,
  // replayed and tested without a browser.
  run?(
    state: WorkspaceState,
    args: ArgsOf<Shape>,
    ctx: CommandContext
  ): WorkspaceState | CommandOutput;
  // What it does outside the workspace: read a file, call a service, save.
  // It may be async. It runs after `run`, and changes the workspace only by
  // dispatching commands.
  effect?(
    args: ArgsOf<Shape>,
    ctx: EffectContext
  ): EffectOutput | Promise<EffectOutput>;
};

// The command, as data for the registry and as a function that makes the
// canonical command: `insert({ side: 'right' })`.
export type DefinedCommand<Shape extends ArgShape> = CommandSpec &
  (keyof InputOf<Shape> extends never
    ? (args?: InputOf<Shape>) => Command
    : {} extends InputOf<Shape>
      ? (args?: InputOf<Shape>) => Command
      : (args: InputOf<Shape>) => Command) & {
    // Only for the compiler: the argument types, for hooks to read.
    readonly __args?: ArgsOf<Shape>;
    readonly __shape?: Shape;
  };

export function defineCommand<const Shape extends ArgShape = {}>(
  definition: CommandDefinition<Shape>
): DefinedCommand<Shape> {
  const entries = Object.entries(definition.args ?? {});
  const letters = new Set<string>();
  for (const [key, { schema }] of entries) {
    if (!schema.alias) continue;
    if (letters.has(schema.alias))
      throw new Error(
        `${definition.name}: alias -${schema.alias} is used twice (${key}).`
      );
    letters.add(schema.alias);
  }
  const positional = entries.filter(([, a]) => a.isPositional).map(([k]) => k);
  const variadic = positional.findIndex(
    (key) => definition.args[key].schema.variadic
  );
  if (variadic >= 0 && variadic !== positional.length - 1)
    throw new Error(
      `${definition.name}: only the last positional argument may be variadic.`
    );
  const completers = Object.fromEntries(
    entries.filter(([, a]) => a.completer).map(([k, a]) => [k, a.completer])
  );
  const spec: CommandSpec = {
    name: definition.name,
    summary: definition.summary,
    mutates: definition.mutates ?? Boolean(definition.run),
    args: {
      properties: Object.fromEntries(entries.map(([k, a]) => [k, a.schema])),
      required: entries
        .filter(([, a]) => a.presence === 'required')
        .map(([k]) => k),
    },
    ...(definition.aliases ? { aliases: definition.aliases } : {}),
    ...(positional.length ? { positional } : {}),
    ...(definition.history ? { history: definition.history } : {}),
    ...(definition.paneKinds ? { paneKinds: definition.paneKinds } : {}),
    ...(definition.run
      ? { run: definition.run as unknown as CommandSpec['run'] }
      : {}),
    ...(definition.effect
      ? { effect: definition.effect as unknown as CommandSpec['effect'] }
      : {}),
    ...(Object.keys(completers).length
      ? { complete: (key, state) => completers[key]?.(state) ?? [] }
      : {}),
  };
  const create = (args: Record<string, Json> = {}): Command => ({
    name: spec.name,
    args: Object.fromEntries(
      Object.entries(args).filter(([, value]) => value !== undefined)
    ),
  });
  // A function has a read-only `name` of its own; the command's replaces it.
  for (const [key, value] of Object.entries(spec))
    Object.defineProperty(create, key, {
      value,
      enumerable: true,
      configurable: true,
    });
  return create as unknown as DefinedCommand<Shape>;
}
