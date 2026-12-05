import type {
  Json,
  PaneProps,
  ParamDefinition,
} from '@constructive-desktop/plugin-workspace/kit';
import {
  paneExtension,
  registerWorkspaceExtension,
} from '@constructive-desktop/plugin-workspace/registry';
import { ArrowUpFromLine, SlidersHorizontal } from 'lucide-react';
import { EmptyState, Panel } from '@constructive-io/ui/workspace-kit';

import { ParamForm } from './param-form.tsx';

export { paramsDocument } from './form.ts';
export { ParamForm } from './param-form.tsx';
export { paramWidgets } from './widgets.tsx';

// Shows the parameters of whatever is selected in the workspace and edits
// them with the command the selection names. It does not know what a flow is.
function Parameters({ store, pane }: PaneProps) {
  const selected = store.selection();
  if (!selected)
    return (
      <EmptyState
        icon={SlidersHorizontal}
        title="No node selected"
        description="Select a node on the canvas to edit its parameters."
      />
    );
  const set = (name: string, value: Json) =>
    store.dispatch(selected.set(name, value), {
      focus: pane.address,
      source: 'parameters',
    });
  // A parameter fed by another node (@/graph/price) shows where it comes
  // from and is not edited here.
  const fed = (value: Json) => typeof value === 'string' && value[0] === '@';
  const definitions: ParamDefinition[] = selected.params.map((param) => {
    const def = selected.definitions?.find((d) => d.name === param.name);
    return fed(param.value)
      ? {
          name: param.name,
          type: 'string',
          label: def?.label,
          group: def?.group,
          row: def?.row,
          schema: { readOnly: true },
        }
      : (def ?? {
          name: param.name,
          type: typeof param.value === 'number' ? 'number' : 'string',
          options: param.options,
        });
  });
  const values = Object.fromEntries(
    selected.params.map((param) => [param.name, param.value])
  );
  const { promote } = selected;
  const promotable = promote
    ? selected.params.filter((p) => !fed(p.value)).map((p) => p.name)
    : [];
  return (
    <div className="min-h-0 flex-1 overflow-auto p-3 text-[13px]">
      <Panel title={selected.title} description={selected.type}>
        {selected.params.length === 0 && (
          <p className="text-muted-foreground">
            This node has no editable parameters.
          </p>
        )}
        {selected.params.length > 0 && (
          <ParamForm
            title={selected.title}
            definitions={definitions}
            values={values}
            onSet={(name, value) => set(name, value).ok}
          />
        )}
        {promotable.length > 0 && (
          <div className="mt-4 border-t border-dashed border-border pt-3">
            <p className="mb-2 text-xs text-muted-foreground">
              Promote to the subnet
            </p>
            <div className="flex flex-wrap gap-1.5">
              {promotable.map((name) => (
                <button
                  key={name}
                  type="button"
                  aria-label={`Promote ${name}`}
                  className="inline-flex h-6 items-center gap-1 rounded-md border border-border bg-card px-2 text-xs shadow-2xs hover:bg-muted"
                  onClick={() =>
                    store.dispatch(promote(name), {
                      focus: pane.address,
                      source: 'parameters',
                    })
                  }
                >
                  <ArrowUpFromLine className="size-3" /> {name}
                </button>
              ))}
            </div>
          </div>
        )}
      </Panel>
    </div>
  );
}

export const parametersExtension = paneExtension('parameters', {
  title: 'Parameters',
  icon: SlidersHorizontal,
  Visual: Parameters,
});

registerWorkspaceExtension(parametersExtension);
