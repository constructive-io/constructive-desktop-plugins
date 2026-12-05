import type {
  Json,
  PaneProps,
} from '@constructive-desktop/plugin-workspace/kit';
import {
  paneExtension,
  registerWorkspaceExtension,
} from '@constructive-desktop/plugin-workspace/registry';
import { SlidersHorizontal } from 'lucide-react';
import { Input } from '@constructive-io/ui/input';
import {
  EmptyState,
  Panel,
  nativeSelectClass,
} from '@constructive-io/ui/workspace-kit';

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
  return (
    <div className="min-h-0 flex-1 overflow-auto p-3 text-[13px]">
      <Panel title={selected.title} description={selected.type}>
        {selected.params.length === 0 && (
          <p className="text-muted-foreground">
            This node has no editable parameters.
          </p>
        )}
        {selected.params.map((param) => (
          <label key={param.name} className="mt-3 block first:mt-0">
            <span className="mb-1.5 block text-xs font-medium text-muted-foreground">
              {param.name}
            </span>
            {param.options ? (
              <select
                className={`${nativeSelectClass} w-full`}
                value={String(param.value)}
                onChange={(event) => set(param.name, event.target.value)}
              >
                {param.options.map((option) => (
                  <option key={option}>{option}</option>
                ))}
              </select>
            ) : (
              // The field keeps what is typed until Enter or leaving it, so one
              // edit is one command.
              <Input
                key={`${selected.title}.${String(param.value)}`}
                size="sm"
                className="font-mono"
                type={typeof param.value === 'number' ? 'number' : 'text'}
                defaultValue={String(param.value)}
                onKeyDown={(event) =>
                  event.key === 'Enter' && event.currentTarget.blur()
                }
                onBlur={(event) => {
                  const text = event.target.value;
                  const numeric = typeof param.value === 'number';
                  const value = numeric ? Number(text) : text;
                  // A blank or refused value goes back to what the node holds.
                  const blank =
                    numeric && (!text.trim() || Number.isNaN(value));
                  if (
                    blank ||
                    (value !== param.value && !set(param.name, value).ok)
                  )
                    event.target.value = String(param.value);
                }}
              />
            )}
          </label>
        ))}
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
