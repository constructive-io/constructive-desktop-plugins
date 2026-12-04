import type {
  ArgSchema,
  Command,
  CommandRegistry,
  CommandSpec,
  Suggestion,
} from './commands.ts';
import {
  allPanes,
  join,
  type Json,
  layoutOf,
  type LayoutNode,
  type WorkspaceState,
} from './model.ts';

// The terminal syntax is sugar. A line is parsed into the canonical command and
// has no behavior of its own. No pipes, variables or globbing.

export type Parsed =
  | { ok: true; command: Command }
  | {
      ok: false;
      error: {
        code: 'syntax' | 'unknown_command' | 'invalid_args';
        message: string;
      };
    };

export function tokenize(line: string): string[] | null {
  const tokens: string[] = [];
  let current = '';
  let quote: string | null = null;
  let open = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (quote) {
      if (char === quote) quote = null;
      else if (char === '\\' && quote === '"' && i + 1 < line.length)
        current += line[(i += 1)];
      else current += char;
    } else if (char === '"' || char === "'") {
      quote = char;
      open = true;
    } else if (char === '\\' && i + 1 < line.length) {
      current += line[(i += 1)];
      open = true;
    } else if (/\s/.test(char)) {
      if (open || current) tokens.push(current);
      current = '';
      open = false;
    } else if (char === '#' && !current && !open) {
      break;
    } else {
      current += char;
    }
  }
  if (quote) return null;
  if (open || current) tokens.push(current);
  return tokens;
}

function coerce(schema: ArgSchema, raw: string, state: WorkspaceState): Json {
  if (schema.type === 'json')
    return /^-?[\d.]+(,-?[\d.]+)+$/.test(raw)
      ? raw.split(',').map(Number)
      : /^-?\d+(\.\d+)?$/.test(raw)
        ? Number(raw)
        : raw;
  if (schema.type === 'number') return Number(raw);
  if (schema.type === 'boolean') return raw !== 'false';
  if (schema.type === 'array')
    return raw
      .split(',')
      .map((item) => (schema.items?.type === 'number' ? Number(item) : item));
  if (schema.format === 'resource') {
    const at = raw.indexOf(':');
    return at < 0
      ? { kind: 'file', id: raw }
      : { kind: raw.slice(0, at), id: raw.slice(at + 1) };
  }
  if (schema.format === 'address' && !raw.startsWith('/'))
    return join(state.view.scope, raw);
  return raw;
}

function nearest(word: string, registry: CommandRegistry): string[] {
  const words = registry
    .list()
    .flatMap((spec) => [...(spec.aliases ?? []), spec.name]);
  return words.filter((w) => w.startsWith(word.slice(0, 2))).slice(0, 4);
}

export function parseLine(
  line: string,
  state: WorkspaceState,
  registry: CommandRegistry
): Parsed {
  const text = line.trim();
  if (text.startsWith('{')) {
    try {
      const command = JSON.parse(text) as Command;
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
        },
      };
    }
  }
  const tokens = tokenize(text);
  if (!tokens)
    return {
      ok: false,
      error: { code: 'syntax', message: 'A quote is not closed.' },
    };
  if (!tokens.length)
    return {
      ok: false,
      error: { code: 'syntax', message: 'Type a command, or "help".' },
    };
  const [word, ...rest] = tokens;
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
      },
    };
  }
  const args: Record<string, Json> = {};
  const positional = [...(spec.positional ?? [])];
  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i];
    let key: string;
    let raw: string;
    if (token.startsWith('--')) {
      key = token.slice(2);
      const schema = spec.args.properties[key];
      if (!schema)
        return {
          ok: false,
          error: {
            code: 'invalid_args',
            message: `${word}: unknown flag --${key}.`,
          },
        };
      if (schema.type === 'boolean') raw = 'true';
      else if (i + 1 < rest.length) raw = rest[(i += 1)];
      else
        return {
          ok: false,
          error: {
            code: 'invalid_args',
            message: `${word}: --${key} needs a value.`,
          },
        };
    } else {
      // A bare word fills the next positional slot whose enum accepts it.
      while (positional.length) {
        const slot = spec.args.properties[positional[0]];
        if (!slot.enum || slot.enum.includes(token) || positional.length === 1)
          break;
        positional.shift();
      }
      if (!positional.length)
        return {
          ok: false,
          error: {
            code: 'invalid_args',
            message: `${word}: unexpected "${token}".`,
          },
        };
      key = positional.shift();
      raw = token;
    }
    args[key] = coerce(spec.args.properties[key], raw, state);
  }
  return { ok: true, command: { name: spec.name, args } };
}

function names(node: LayoutNode | null): string[] {
  if (!node) return [];
  return node.type === 'split'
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
  const tokens = tokenize(line) ?? [];
  const partial = /\s$/.test(line) || !tokens.length ? '' : tokens.pop();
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
  const last = tokens.at(-1);
  if (
    tokens.length > 1 &&
    last.startsWith('--') &&
    spec.args.properties[last.slice(2)]?.type !== 'boolean'
  )
    return match(valuesFor(spec, last.slice(2), state));
  if (partial.startsWith('--'))
    return match(
      Object.entries(spec.args.properties)
        .filter(([key]) => !tokens.includes(`--${key}`))
        .map(([key, schema]) => ({
          value: `--${key}`,
          detail: schema.description,
        }))
    );
  let used = 0;
  for (let i = 1; i < tokens.length; i += 1) {
    if (tokens[i].startsWith('--')) {
      if (spec.args.properties[tokens[i].slice(2)]?.type !== 'boolean') i += 1;
    } else used += 1;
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
      const kind = schema.enum
        ? schema.enum.join('|')
        : (schema.format ?? schema.type);
      const required = spec.args.required?.includes(key) ? ' (required)' : '';
      return `  --${key.padEnd(10)} ${kind}${required}${schema.description ? `  ${schema.description}` : ''}`;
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
