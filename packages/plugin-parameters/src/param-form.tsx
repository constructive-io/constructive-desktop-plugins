import type {
  Json,
  ParamDefinition,
} from '@constructive-desktop/plugin-workspace/kit';
import {
  type BlockRegistry,
  composeRegistry,
  DocumentRenderer,
} from 'blocks-renderer';
import { useEffect, useMemo, useRef, useState } from 'react';

import { paramsDocument } from './form.ts';
import { paramWidgets } from './widgets.tsx';

// A parameter window: a form generated from parameter definitions and drawn
// by the Blocks renderer. `onSet` gets one parameter at a time and says
// whether the value was taken; a refused one goes back to what is held.
// `widgets` is layered over the built-in ones, to add or swap a field.
export function ParamForm({
  title,
  definitions,
  values,
  onSet,
  widgets,
}: {
  title: string;
  definitions: readonly ParamDefinition[];
  values: Record<string, Json>;
  onSet(name: string, value: Json): boolean;
  widgets?: BlockRegistry;
}) {
  const document = useMemo(
    () => paramsDocument(title, definitions),
    // The definitions are rebuilt on every change of the workspace.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [title, JSON.stringify(definitions)]
  );
  const registry = useMemo(
    () => (widgets ? composeRegistry(paramWidgets, widgets) : paramWidgets),
    [widgets]
  );
  const [refused, setRefused] = useState(0);
  // Starting over would drop the keyboard's place in the form, so the field
  // that was being edited is given it back.
  const root = useRef<HTMLDivElement>(null);
  const editing = useRef<string | null>(null);
  const key = `${JSON.stringify(values)}:${refused}`;
  useEffect(() => {
    const name = editing.current;
    editing.current = null;
    if (!name) return;
    root.current
      ?.querySelector<HTMLElement>(
        `[data-param="${CSS.escape(name)}"] :is(select, input)`
      )
      ?.focus();
  }, [key]);
  return (
    <div ref={root}>
      <DocumentRenderer
        // The form holds its own values, so it starts over whenever the ones it
        // was given change (an undo, a command typed elsewhere) or are refused.
        key={key}
        document={document}
        registry={registry}
        initialValues={values}
        onChange={(next) => {
          const active = globalThis.document?.activeElement;
          // A menu keeps the keyboard while its options are gone through; a
          // field that was left (Enter, Tab, a click elsewhere) does not.
          editing.current =
            active instanceof HTMLSelectElement &&
            root.current?.contains(active)
              ? (active.closest<HTMLElement>('[data-param]')?.dataset.param ??
                null)
              : null;
          for (const def of definitions) {
            const value = next[def.name] as Json;
            if (JSON.stringify(value) === JSON.stringify(values[def.name]))
              continue;
            if (!onSet(def.name, value)) setRefused((n) => n + 1);
          }
        }}
      />
    </div>
  );
}
