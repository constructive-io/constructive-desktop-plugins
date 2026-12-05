import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { PostgreSQL, sql } from '@codemirror/lang-sql';
import { yaml } from '@codemirror/lang-yaml';
import { Compartment, Transaction, type Extension } from '@codemirror/state';
import { EditorView, keymap, lineNumbers } from '@codemirror/view';
import { vscodeDarkInit, vscodeLightInit } from '@uiw/codemirror-theme-vscode';
import { useEffect, useRef } from 'react';

function language(path: string): Extension {
  switch (path.split('.').at(-1)?.toLowerCase()) {
    case 'tsx':
      return javascript({ jsx: true, typescript: true });
    case 'ts':
    case 'mts':
    case 'cts':
      return javascript({ typescript: true });
    case 'jsx':
      return javascript({ jsx: true });
    case 'js':
    case 'mjs':
    case 'cjs':
      return javascript();
    case 'json':
      return json();
    case 'sql':
      return sql({ dialect: PostgreSQL });
    case 'css':
      return css();
    case 'html':
    case 'htm':
      return html();
    case 'md':
    case 'mdx':
      // Highlight Markdown without rewriting list/quote continuation text.
      // Enter and Backspace retain the regular editor's predictable behavior.
      return markdown({ addKeymap: false });
    case 'yml':
    case 'yaml':
      return yaml();
    default:
      return [];
  }
}

// Match Desktop's CodeMirror engine and VS Code themes without importing
// private Desktop code. Host tokens keep the editor on the same surface.
function appearance(dark: boolean): Extension {
  const settings = {
    fontFamily: 'var(--font-mono, monospace)',
    fontSize: '12px',
    background: 'var(--card)',
    gutterBackground: 'var(--card)',
    gutterForeground: 'var(--muted-foreground)',
  };
  return [
    dark ? vscodeDarkInit({ settings }) : vscodeLightInit({ settings }),
    EditorView.theme({
      '&': { height: '100%' },
      '.cm-scroller': { overflow: 'auto', lineHeight: '1.55' },
      '.cm-content': { padding: '8px 0' },
      '.cm-lineNumbers .cm-gutterElement': {
        padding: '0 10px 0 8px',
        minWidth: '2.25em',
      },
      '&.cm-focused': { outline: 'none' },
    }),
  ];
}

/** A small editor view; the pane owns its document, not this component. */
export function CodeEditor({
  path,
  value,
  onChange,
}: {
  path: string;
  value: string;
  onChange: (text: string) => void;
}) {
  const parent = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  const latest = useRef({ value, onChange });
  latest.current = { value, onChange };

  useEffect(() => {
    const element = parent.current!;
    const theme = new Compartment();
    let dark = Boolean(element.closest('.dark'));
    const view = new EditorView({
      parent: element,
      doc: latest.current.value,
      extensions: [
        lineNumbers(),
        history(),
        language(path),
        theme.of(appearance(dark)),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        EditorView.contentAttributes.of({
          'aria-label': `Editor for ${path || 'untitled file'}`,
        }),
        EditorView.updateListener.of((update) => {
          if (
            update.docChanged &&
            !update.transactions.some((t) => t.annotation(Transaction.remote))
          ) {
            latest.current.onChange(update.state.doc.toString());
          }
        }),
      ],
    });
    editor.current = view;
    const observer = new MutationObserver(() => {
      const next = Boolean(element.closest('.dark'));
      if (next === dark) return;
      dark = next;
      view.dispatch({ effects: theme.reconfigure(appearance(dark)) });
    });
    // A saved group can mount this view in a detached portal and attach it
    // later. Watch attachment as well as ancestor theme changes.
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class'],
    });
    return () => {
      observer.disconnect();
      editor.current = null;
      view.destroy();
    };
  }, [path]);

  useEffect(() => {
    const view = editor.current;
    if (view && view.state.doc.toString() !== value) {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: value },
        annotations: [
          Transaction.remote.of(true),
          Transaction.addToHistory.of(false),
        ],
      });
    }
  }, [value]);

  return (
    <div ref={parent} className="min-h-0 flex-1 overflow-hidden bg-card" />
  );
}
