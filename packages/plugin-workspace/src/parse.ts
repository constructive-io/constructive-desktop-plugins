import type {
  ArgSchema,
  Command,
  CommandRegistry,
  CommandSpec,
  Suggestion,
} from './commands.ts';
import {
  parseScript,
  type Span,
  type Statement,
  tokenize,
  type Word,
} from './syntax.ts';
import {
  allPanes,
  join,
  type Json,
  layoutOf,
  type LayoutNode,
  type WorkspaceState,
} from './model.ts';

// The terminal syntax is sugar. `syntax.ts` reads a line into statements;
// here a statement is bound to a command's declared arguments, giving the
// canonical command. A line has no behavior of its own.

export type ParseError = {
  code: 'syntax' | 'unknown_command' | 'invalid_args';
  message: string;
  // Where in the text the problem is.
  span?: Span;
};
export type Parsed =
  { ok: true; command: Command } | { ok: false; error: ParseError };

export { tokenize };

class BindError extends Error {
  span: Span;
  constructor(message: string, span: Span) {
    super(message);
    this.span = { from: span.from, to: span.to };
  }
}

function coerce(
  word: string,
  key: string,
  schema: ArgSchema,
  raw: Word,
  state: WorkspaceState
): Json {
  const fail = (expected: string): never => {
    throw new BindError(
      `${word}: "${key}" must be ${expected}, not "${raw.text}".`,
      raw
    );
  };
  const number = (text: string) => {
    const value = text.trim() === '' ? NaN : Number(text);
    return Number.isFinite(value) ? value : fail('a number');
  };
  const text = raw.text;
  // The command reads the text: only it knows what the value is for.
  if (schema.type === 'json') return text;
  if (schema.type === 'number') return number(text);
  if (schema.type === 'boolean')
    return text === 'true'
      ? true
      : text === 'false'
        ? false
        : fail('true or false');
  if (schema.type === 'array')
    return text
      .split(',')
      .map((item) => (schema.items?.type === 'number' ? number(item) : item));
  if (schema.format === 'resource') {
    const at = text.indexOf(':');
    return at < 0
      ? { kind: 'file', id: text }
      : { kind: text.slice(0, at), id: text.slice(at + 1) };
  }
  if (schema.type === 'object') {
    try {
      const value = JSON.parse(text) as Json;
      if (value && typeof value === 'object' && !Array.isArray(value))
        return value;
    } catch {
      // Reported below.
    }
    return fail('a JSON object');
  }
  if (schema.enum && !schema.enum.includes(text))
    return fail(`one of ${schema.enum.join(', ')}`);
  if (schema.format === 'address' && !text.startsWith('/'))
    return join(state.view.scope, text);
  return text;
}

function nearest(word: string, registry: CommandRegistry): string[] {
  const words = registry
    .list()
    .flatMap((spec) => [...(spec.aliases ?? []), spec.name]);
  return words.filter((w) => w.startsWith(word.slice(0, 2))).slice(0, 4);
}

function bindJson(statement: Statement & { kind: 'json' }): Parsed {
  try {
    const command = JSON.parse(statement.text) as Command;
    if (typeof command.name !== 'string')
      throw new Error('A command needs a name.');
    return {
      ok: true,
      command: { name: command.name, args: command.args ?? {} },
    };
  } catch (caught) {
    return {
      ok: false,
      error: {
        code: 'syntax',
        message: `Not a JSON command: ${(caught as Error).message}`,
        span: statement,
      },
    };
  }
}

// Binds one statement to the command it names. The state is only read for
// what a bare address means: the group on screen.
export function bind(
  statement: Statement,
  state: WorkspaceState,
  registry: CommandRegistry
): Parsed {
  if (statement.kind === 'json') return bindJson(statement);
  const [head, ...rest] = statement.words;
  const word = head.text;
  const spec = registry.get(word);
  if (!spec) {
    const close = nearest(word, registry);
    const hint = close.length
      ? ` Did you mean ${close.join(', ')}?`
      : ' Try "help".';
    return {
      ok: false,
      error: {
        code: 'unknown_command',
        message: `Unknown command "${word}".${hint}`,
        span: { from: head.from, to: head.to },
      },
    };
  }
  const properties = spec.args.properties;
  const letters = new Map(
    Object.entries(properties)
      .filter(([, schema]) => schema.alias)
      .map(([key, schema]) => [schema.alias, key])
  );
  const args: Record<string, Json> = {};
  const positional = [...(spec.positional ?? [])];
  const refuse = (message: string, span: Span): never => {
    throw new BindError(`${word}: ${message}`, span);
  };
  try {
    let bare = false;
    for (let i = 0; i < rest.length; i += 1) {
      const token = rest[i];
      // A flag takes the next word as its value; a boolean takes none.
      const flag = (key: string, inline?: Word) => {
        const schema = properties[key];
        if (inline) args[key] = coerce(word, key, schema, inline, state);
        else if (schema.type === 'boolean') args[key] = true;
        else if (i + 1 < rest.length)
          args[key] = coerce(word, key, schema, rest[(i += 1)], state);
        else refuse(`--${key} needs a value.`, token);
      };
      if (!bare && !token.quoted && token.text === '--') {
        // Everything after "--" is a value, even when it starts with a dash.
        bare = true;
      } else if (
        !bare &&
        // In --key="a value" only the value is quoted: it is still a flag.
        (token.quoted
          ? /^--[^=]+=/.test(token.lead)
          : token.text.startsWith('--'))
      ) {
        const equals = token.text.indexOf('=');
        const key = token.text.slice(2, equals < 0 ? undefined : equals);
        const inline: Word | undefined =
          equals < 0
            ? undefined
            : {
                text: token.text.slice(equals + 1),
                quoted: false,
                from: token.from + equals + 1,
                to: token.to,
              };
        const negated = key.startsWith('no-') ? key.slice(3) : null;
        if (properties[key]) flag(key, inline);
        else if (negated && properties[negated]?.type === 'boolean' && !inline)
          args[negated] = false;
        else refuse(`unknown flag --${key}.`, token);
      } else if (
        !bare &&
        !token.quoted &&
        letters.size &&
        /^-[a-zA-Z]+$/.test(token.text)
      ) {
        // Short flags may be joined: -fv. Only the last may take a value.
        const given = [...token.text.slice(1)];
        given.forEach((letter, at) => {
          const key = letters.get(letter);
          if (!key) refuse(`unknown flag -${letter}.`, token);
          if (at < given.length - 1 && properties[key].type !== 'boolean')
            refuse(`-${letter} needs a value, so it goes last.`, token);
          flag(key);
        });
      } else {
        // A bare word fills the next positional slot whose enum accepts it.
        while (positional.length > 1) {
          const slot = properties[positional[0]];
          if (!slot.enum || slot.enum.includes(token.text)) break;
          positional.shift();
        }
        if (!positional.length) refuse(`unexpected "${token.text}".`, token);
        const key = positional[0];
        const schema = properties[key];
        if (schema.variadic) {
          const item = { ...schema, variadic: false };
          const values = coerce(word, key, item, token, state) as Json[];
          args[key] = [...((args[key] as Json[]) ?? []), ...values];
        } else {
          positional.shift();
          args[key] = coerce(word, key, schema, token, state);
        }
      }
    }
  } catch (caught) {
    if (!(caught instanceof BindError)) throw caught;
    return {
      ok: false,
      error: {
        code: 'invalid_args',
        message: caught.message,
        span: caught.span,
      },
    };
  }
  return { ok: true, command: { name: spec.name, args } };
}

const noCommand: Parsed = {
  ok: false,
  error: { code: 'syntax', message: 'Type a command, or "help".' },
};

// The statements of a script, or what is wrong with its syntax. Each
// statement is bound when it is its turn to run, since a bare address is
// read in the group the commands before it left on screen.
export function parseStatements(
  text: string
): { ok: true; statements: Statement[] } | { ok: false; error: ParseError } {
  const { statements, errors } = parseScript(text);
  if (errors.length) {
    const [{ message, from, to }] = errors;
    return {
      ok: false,
      error: { code: 'syntax', message, span: { from, to } },
    };
  }
  if (!statements.length) return noCommand as { ok: false; error: ParseError };
  return { ok: true, statements };
}

// One line that is one command. A script of several is run by the store.
export function parseLine(
  line: string,
  state: WorkspaceState,
  registry: CommandRegistry
): Parsed {
  const parsed = parseStatements(line);
  if (parsed.ok === false) return parsed;
  const [first, second] = parsed.statements;
  if (second)
    return {
      ok: false,
      error: {
        code: 'syntax',
        message: 'This takes one command, and the line has more than one.',
        span: second,
      },
    };
  return bind(first, state, registry);
}

function names(node: LayoutNode | null): string[] {
  if (!node) return [];
  return node.type === 'split' || node.type === 'tabs'
    ? [node.name, ...node.children.flatMap(names)]
    : [node.name];
}

function valuesFor(
  spec: CommandSpec,
  arg: string,
  state: WorkspaceState
): Suggestion[] {
  const schema = spec.args.properties[arg];
  if (!schema) return [];
  if (schema.enum) return schema.enum.map((value) => ({ value, detail: arg }));
  if (schema.format === 'address')
    return [
      ...names(layoutOf(state.graph, state.view.scope)).map((value) => ({
        value,
        detail: 'here',
      })),
      ...allPanes(state.graph).map((pane) => ({
        value: pane.address,
        detail: pane.kind,
      })),
    ];
  return spec.complete?.(arg, state) ?? [];
}

// Suggestions for the word under the cursor at the end of `line`.
export function complete(
  line: string,
  state: WorkspaceState,
  registry: CommandRegistry
): Suggestion[] {
  // Only the command being typed: what follows the last ";".
  const typing = parseScript(line).statements.at(-1);
  const ended = /[\s;]$/.test(line);
  const tokens =
    typing?.kind === 'command' && !(ended && /;\s*$/.test(line))
      ? typing.words.map((w) => w.text)
      : [];
  const partial = ended || !tokens.length ? '' : tokens.pop();
  const match = (list: Suggestion[]) => {
    const seen = new Set<string>();
    return list.filter(
      (item) =>
        item.value.startsWith(partial) &&
        !seen.has(item.value) &&
        seen.add(item.value)
    );
  };
  if (!tokens.length)
    return match(
      registry.list().flatMap((spec) =>
        [...(spec.aliases ?? []), spec.name].map((value) => ({
          value,
          detail: spec.summary,
        }))
      )
    );
  const spec = registry.get(tokens[0]);
  if (!spec) return [];
  // The argument a flag word names, and whether the next word is its value.
  const flagOf = (token: string) => {
    const short = /^-[a-zA-Z]$/.test(token)
      ? Object.keys(spec.args.properties).find(
          (key) => spec.args.properties[key].alias === token[1]
        )
      : undefined;
    if (!short && !token.startsWith('--')) return null;
    const inline = !short && token.includes('=');
    const key = short ?? token.slice(2).split('=')[0];
    const takesNext =
      !inline &&
      !!spec.args.properties[key] &&
      spec.args.properties[key].type !== 'boolean';
    return { key, takesNext };
  };
  const last = tokens.length > 1 ? flagOf(tokens.at(-1)) : null;
  if (last?.takesNext) return match(valuesFor(spec, last.key, state));
  const equals = partial.startsWith('--') ? partial.indexOf('=') : -1;
  if (equals > 0) {
    // --key=val: the values of that argument, written with the flag.
    const flag = partial.slice(0, equals + 1);
    return match(
      valuesFor(spec, partial.slice(2, equals), state).map((item) => ({
        ...item,
        value: `${flag}${item.value}`,
      }))
    );
  }
  if (partial.startsWith('--'))
    return match(
      Object.entries(spec.args.properties)
        .filter(([key]) => !tokens.some((token) => flagOf(token)?.key === key))
        .map(([key, schema]) => ({
          value: `--${key}`,
          detail: schema.description,
        }))
    );
  let used = 0;
  for (let i = 1; i < tokens.length; i += 1) {
    const flag = flagOf(tokens[i]);
    if (flag?.takesNext) i += 1;
    else if (!flag) used += 1;
  }
  const slots = (spec.positional ?? []).slice(used);
  // An optional slot can be skipped, so the one after it is offered too.
  const offered = spec.args.required?.includes(slots[0])
    ? slots.slice(0, 1)
    : slots.slice(0, 2);
  return match(offered.flatMap((arg) => valuesFor(spec, arg, state)));
}

export function help(registry: CommandRegistry, name?: string): string {
  if (name) {
    const spec = registry.get(name);
    if (!spec) return `No command "${name}".`;
    const word = spec.aliases?.[0] ?? spec.name;
    const usage = [
      word,
      ...(spec.positional ?? []).map((arg) => `<${arg}>`),
    ].join(' ');
    const rows = Object.entries(spec.args.properties).map(([key, schema]) => {
      const short = schema.alias ? `-${schema.alias}, ` : '';
      const kind = schema.enum
        ? schema.enum.join('|')
        : (schema.format ?? schema.type);
      const required = spec.args.required?.includes(key) ? ' (required)' : '';
      return `  ${short}--${key.padEnd(10)} ${kind}${required}${schema.description ? `  ${schema.description}` : ''}`;
    });
    return [`${spec.name} — ${spec.summary}`, `usage: ${usage}`, ...rows].join(
      '\n'
    );
  }
  const groups = new Map<string, string[]>();
  for (const spec of registry.list()) {
    const owner = registry.owner(spec);
    const word = spec.aliases?.[0] ?? spec.name;
    groups.set(owner, [
      ...(groups.get(owner) ?? []),
      `  ${word.padEnd(13)} ${spec.summary}`,
    ]);
  }
  return [...groups]
    .map(([owner, rows]) => [`${owner}:`, ...rows].join('\n'))
    .join('\n');
}
