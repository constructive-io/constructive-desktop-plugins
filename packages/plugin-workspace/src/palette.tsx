import { Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import type { CommandRegistry } from './commands.ts';
import { keyOf, type KeyMap } from './keys.ts';
import type { WorkspaceState } from './model.ts';
import {
  formatKey,
  type PaletteItem,
  paletteItems,
  searchPalette,
} from './palette.ts';

export function CommandPalette({
  registry,
  keys,
  state,
  onChoose,
  onClose,
}: {
  registry: CommandRegistry;
  keys: KeyMap;
  state: WorkspaceState;
  onChoose(item: PaletteItem): void;
  onClose(): void;
}) {
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const mac =
    typeof navigator !== 'undefined' && /mac/i.test(navigator.platform);
  const items = searchPalette(paletteItems(registry, keys, state), query);
  const index = Math.min(at, items.length - 1);
  useEffect(() => {
    list.current?.children[index]?.scrollIntoView({ block: 'nearest' });
  }, [index]);

  return (
    <div
      className="absolute inset-0 z-50 flex items-start justify-center bg-background/60 pt-[12vh]"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-label="Command palette"
        className="flex max-h-[60%] w-[34rem] max-w-[90%] flex-col overflow-hidden rounded-lg border border-border bg-background shadow-xl"
      >
        <label className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
          <Search className="size-4 shrink-0 text-muted-foreground" />
          <input
            autoFocus
            role="combobox"
            aria-expanded
            aria-controls="workspace-palette-list"
            aria-label="Search commands"
            className="min-w-0 flex-1 bg-transparent text-sm outline-none"
            placeholder="Search commands"
            spellCheck={false}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setAt(0);
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                const step = event.key === 'ArrowDown' ? 1 : -1;
                if (items.length)
                  setAt((index + step + items.length) % items.length);
              } else if (/^(shift\+)?tab$/.test(keyOf(event))) {
                // Focus stays in the palette while it is open.
                event.preventDefault();
              } else if (keyOf(event) === 'enter') {
                // Only the bare key: mod+enter may be bound to a command.
                event.preventDefault();
                if (items[index]) onChoose(items[index]);
              } else if (event.key === 'Escape') {
                event.preventDefault();
                onClose();
              }
            }}
          />
        </label>
        <ul
          ref={list}
          id="workspace-palette-list"
          role="listbox"
          className="min-h-0 flex-1 overflow-auto p-1"
        >
          {items.map((item, row) => (
            <li
              key={item.line}
              role="option"
              aria-selected={row === index}
              className={`flex cursor-pointer items-center gap-3 rounded px-2 py-1.5 text-xs ${row === index ? 'bg-muted' : ''}`}
              onMouseMove={() => row !== index && setAt(row)}
              onClick={() => onChoose(item)}
            >
              <span className="shrink-0 font-mono font-medium">
                {item.line}
                {item.needsArgs && '…'}
              </span>
              <span className="min-w-0 flex-1 truncate text-muted-foreground">
                {item.summary}
              </span>
              {item.owner !== 'core' && (
                <span className="shrink-0 rounded bg-muted px-1 text-[10px] text-muted-foreground">
                  {item.owner}
                </span>
              )}
              {item.keys.map((key) => (
                <kbd
                  key={key}
                  className="shrink-0 rounded border border-border bg-muted px-1 font-mono text-[10px]"
                >
                  {formatKey(key, mac)}
                </kbd>
              ))}
            </li>
          ))}
          {items.length === 0 && (
            <li className="px-2 py-3 text-center text-xs text-muted-foreground">
              No command matches "{query}".
            </li>
          )}
        </ul>
      </div>
    </div>
  );
}
