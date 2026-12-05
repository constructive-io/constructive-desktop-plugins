import type { CommandRegistry } from './commands.ts';
import type { KeyMap } from './keys.ts';
import type { WorkspaceState } from './model.ts';

// One row of the command palette. It is read from the registry the terminal
// runs and from the key map, so a plugin's commands and a rebound key show up
// without the palette knowing about them.
export type PaletteItem = {
  // The terminal line the row stands for: a command word, or a bound line.
  line: string;
  name: string;
  summary: string;
  owner: string;
  // Keys that run exactly this line.
  keys: string[];
  // The command needs arguments, so the row fills the command line instead of
  // running.
  needsArgs: boolean;
  words: string[];
};

export function paletteItems(
  registry: CommandRegistry,
  keys: KeyMap,
  state: WorkspaceState
): PaletteItem[] {
  const bound = new Map<string, string[]>();
  for (const [key, line] of Object.entries(keys)) {
    const text = line.trim();
    bound.set(text, [...(bound.get(text) ?? []), key]);
  }
  const items: PaletteItem[] = registry.list().map((spec) => {
    const words = [...(spec.aliases ?? []), spec.name];
    return {
      line: words[0],
      name: spec.name,
      summary: spec.summary,
      owner: registry.owner(spec),
      keys: words.flatMap((word) => bound.get(word) ?? []),
      needsArgs: (spec.args.required?.length ?? 0) > 0,
      words,
    };
  });
  // A key bound to a command with arguments ("focus next") is its own row.
  for (const [line, lineKeys] of bound) {
    const spec = /\s/.test(line) && registry.get(line.split(/\s+/)[0]);
    if (spec)
      items.push({
        line,
        name: spec.name,
        summary: spec.summary,
        owner: registry.owner(spec),
        keys: lineKeys,
        needsArgs: false,
        words: [line, spec.name],
      });
  }
  // A command that needs one thing named, and can say what there is to name,
  // has a row for each: "add-node math", and every type a plugin or the
  // workspace added.
  for (const spec of registry.list()) {
    const [first, ...rest] = spec.args.required ?? [];
    if (!first || rest.length || spec.positional?.[0] !== first) continue;
    const word = spec.aliases?.[0] ?? spec.name;
    for (const { value, detail } of spec.complete?.(first, state) ?? []) {
      const line = `${word} ${value}`;
      if (items.some((item) => item.line === line)) continue;
      items.push({
        line,
        name: spec.name,
        summary: detail ?? spec.summary,
        owner: registry.owner(spec),
        keys: [],
        needsArgs: false,
        words: [line, value, spec.name],
      });
    }
  }
  return items;
}

// Every word of the query must appear in the row. Rows whose command starts
// with the query come first, then rows whose command contains it.
export function searchPalette(
  items: PaletteItem[],
  query: string
): PaletteItem[] {
  const text = query.trim().toLowerCase();
  if (!text) return items;
  const parts = text.split(/\s+/);
  const rank = (item: PaletteItem) =>
    item.words.some((word) => word.toLowerCase().startsWith(text))
      ? 0
      : item.words.some((word) => word.toLowerCase().includes(text))
        ? 1
        : 2;
  return items
    .filter((item) => {
      const hay = [...item.words, item.summary, item.owner]
        .join(' ')
        .toLowerCase();
      return parts.every((part) => hay.includes(part));
    })
    .map((item, index) => ({ item, index, rank: rank(item) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ item }) => item);
}

const NAMES: Record<string, [string, string]> = {
  mod: ['Ctrl', '⌘'],
  alt: ['Alt', '⌥'],
  shift: ['Shift', '⇧'],
};

// "mod+shift+z" is shown as Ctrl+Shift+Z, or ⌘⇧Z on a Mac.
export function formatKey(key: string, mac = false): string {
  const parts = key.endsWith('+')
    ? [...key.slice(0, -1).split('+').filter(Boolean), '+']
    : key.split('+');
  return parts
    .map((part, index) =>
      index < parts.length - 1 && NAMES[part]
        ? NAMES[part][mac ? 1 : 0]
        : part.length === 1
          ? part.toUpperCase()
          : part[0].toUpperCase() + part.slice(1)
    )
    .join(mac ? '' : '+');
}
