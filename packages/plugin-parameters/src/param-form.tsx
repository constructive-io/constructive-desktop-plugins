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
  // Starting over would drop the keyboard's place in the form, so the control
  // that has it (a menu being gone through, the field tabbed into) is given
  // it back.
  const root = useRef<HTMLDivElement>(null);
  const place = useRef<{ name: string; at: number } | null>(null);
  const CONTROLS = ':is(select, input)';
  const keep = (target: EventTarget | null) => {
    const field =
      target instanceof HTMLElement && root.current?.contains(target)
        ? target.closest<HTMLElement>('[data-param]')
        : null;
    const name = field?.dataset.param;
    place.current =
      field && name
        ? {
            name,
            at: [...field.querySelectorAll(CONTROLS)].indexOf(
              target as HTMLElement
            ),
          }
        : null;
  };
  const key = `${JSON.stringify(values)}:${refused}`;
  const sent = useRef('');
  useEffect(() => {
    sent.current = '';
    const held = place.current;
    if (!held) return;
    root.current
      ?.querySelectorAll<HTMLElement>(
        `[data-param="${CSS.escape(held.name)}"] ${CONTROLS}`
      )
      [held.at]?.focus();
  }, [key]);
  return (
    <div
      ref={root}
      onFocusCapture={(event) => keep(event.target)}
      // Where the keyboard goes next is known before the field left gives
      // its value.
      onBlurCapture={(event) => keep(event.relatedTarget)}
    >
      <DocumentRenderer
        // The form holds its own values, so it starts over whenever the ones it
        // was given change (an undo, a command typed elsewhere) or are refused.
        key={key}
        document={document}
        registry={registry}
        initialValues={values}
        // The renderer gives a change while React is rendering, when no other
        // component may be updated, so it is taken up right after, once.
        onChange={(next) =>
          queueMicrotask(() => {
            for (const def of definitions) {
              const value = next[def.name] as Json;
              const given = JSON.stringify([def.name, value]);
              if (
                given === sent.current ||
                JSON.stringify(value) === JSON.stringify(values[def.name])
              )
                continue;
              sent.current = given;
              if (!onSet(def.name, value)) setRefused((n) => n + 1);
            }
          })
        }
      />
    </div>
  );
}
