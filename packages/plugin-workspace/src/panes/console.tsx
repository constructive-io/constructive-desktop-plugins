import { keyOf } from '../keys.ts';
import { type KeyboardEvent, useEffect, useRef, useState } from 'react';

import type { PaneEntry } from '../model.ts';
import { complete } from '../parse.ts';
import type { WorkspaceStore } from '../store.ts';

type Line = { kind: 'in' | 'out' | 'err'; text: string };

const TONE = {
  in: 'text-foreground',
  out: 'text-muted-foreground',
  err: 'text-destructive',
};

// A command line bound to one pane. A command typed here acts on this pane
// unless the line names another target.
export function Console({
  store,
  pane,
  intro,
}: {
  store: WorkspaceStore;
  pane: PaneEntry;
  intro?: string;
}) {
  const [lines, setLines] = useState<Line[]>([]);
  const [value, setValue] = useState('');
  const [hints, setHints] = useState<string[]>([]);
  const history = useRef<string[]>([]);
  const cursor = useRef(0);
  const end = useRef<HTMLDivElement>(null);
  const cwd = pane.context.cwd ?? '/workspace';

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [lines, hints]);

  function run(line: string) {
    const typed: Line = { kind: 'in', text: `${pane.name} ${cwd} $ ${line}` };
    history.current.push(line);
    cursor.current = history.current.length;
    setHints([]);
    if (line.trim() === 'clear') return setLines([]);
    if (pane.context.terminalMode === 'shell' && !/^mode\b/.test(line.trim()))
      return setLines((all) => [
        ...all,
        typed,
        {
          kind: 'err',
          text: 'Shell mode has no shell behind it in this prototype. Type "mode command".',
        },
      ]);
    const result = store.runLine(line, { focus: pane.address });
    const reply: Line | null =
      result.ok === false
        ? { kind: 'err', text: result.error.message }
        : result.output
          ? { kind: 'out', text: result.output }
          : null;
    // What a script printed before one of its commands failed.
    const before: Line[] =
      result.ok === false && result.output
        ? [{ kind: 'out', text: result.output }]
        : [];
    setLines((all) => [...all, typed, ...before, ...(reply ? [reply] : [])]);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (keyOf(event) === 'enter' && value.trim()) {
      run(value);
      setValue('');
    } else if (event.key === 'Tab' && !event.shiftKey && value.trim()) {
      // An empty line has nothing to complete, so Tab leaves the terminal.
      event.preventDefault();
      const state = store.getSnapshot();
      const view = { ...state.view, focus: pane.address };
      const found = complete(value, { ...state, view }, store.registry).map(
        (s) => s.value
      );
      if (found.length === 1) {
        const stem = value.replace(/[^\s;]*$/, '');
        setValue(`${stem}${found[0]}${found[0].endsWith('/') ? '' : ' '}`);
        setHints([]);
      } else setHints(found.slice(0, 24));
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      const next = cursor.current + (event.key === 'ArrowUp' ? -1 : 1);
      cursor.current = Math.max(0, Math.min(history.current.length, next));
      setValue(history.current[cursor.current] ?? '');
    }
  }

  return (
    <div
      className="flex min-h-0 flex-1 flex-col overflow-auto bg-background p-2 font-mono text-xs leading-5"
      onClick={(event) => event.currentTarget.querySelector('input')?.focus()}
    >
      {intro && (
        <pre className="whitespace-pre-wrap text-muted-foreground">{intro}</pre>
      )}
      {lines.map((line, index) => (
        <pre key={index} className={`whitespace-pre-wrap ${TONE[line.kind]}`}>
          {line.text}
        </pre>
      ))}
      {hints.length > 0 && (
        <pre className="whitespace-pre-wrap text-primary">
          {hints.join('  ')}
        </pre>
      )}
      <label className="flex items-center gap-2">
        <span className="shrink-0 text-primary">
          {pane.name} {cwd} $
        </span>
        <input
          aria-label={`Command line of ${pane.name}`}
          className="min-w-0 flex-1 bg-transparent text-foreground outline-none"
          spellCheck={false}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={onKeyDown}
        />
      </label>
      <div ref={end} />
    </div>
  );
}
