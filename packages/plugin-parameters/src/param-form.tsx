import type {
  Json,
  ParamDefinition,
} from '@constructive-desktop/plugin-workspace/kit';
import {
  type BlockRegistry,
  composeRegistry,
  DocumentRenderer,
} from 'blocks-renderer';
import { useMemo, useState } from 'react';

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
  return (
    <DocumentRenderer
      // The form holds its own values, so it starts over whenever the ones it
      // was given change (an undo, a command typed elsewhere) or are refused.
      key={`${JSON.stringify(values)}:${refused}`}
      document={document}
      registry={registry}
      initialValues={values}
      onChange={(next) => {
        for (const def of definitions) {
          const value = next[def.name] as Json;
          if (JSON.stringify(value) === JSON.stringify(values[def.name]))
            continue;
          if (!onSet(def.name, value)) setRefused((n) => n + 1);
        }
      }}
    />
  );
}
