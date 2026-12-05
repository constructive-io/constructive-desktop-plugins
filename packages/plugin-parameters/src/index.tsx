import type {
  Json,
  PaneProps,
} from '@constructive-desktop/plugin-workspace/kit';
import {
  paneExtension,
  registerWorkspaceExtension,
} from '@constructive-desktop/plugin-workspace/registry';
import { SlidersHorizontal } from 'lucide-react';

const FIELD =
  'w-full rounded border border-border bg-background px-1.5 py-0.5 font-mono';

// Shows the parameters of whatever is selected in the workspace and edits
// them with the command the selection names. It does not know what a flow is.
function Parameters({ store, pane }: PaneProps) {
  const selected = store.selection();
  if (!selected)
    return (
      <p className="p-3 text-xs text-muted-foreground">
        Select a node to see its parameters.
      </p>
    );
  const set = (name: string, value: Json) =>
    store.dispatch(selected.set(name, value), {
      focus: pane.address,
      source: 'parameters',
    });
  return (
    <div className="min-h-0 flex-1 overflow-auto p-2 text-xs">
      <p className="mb-2 font-medium">
        {selected.title}{' '}
        <span className="font-normal text-muted-foreground">
          {selected.type}
        </span>
      </p>
      {selected.params.length === 0 && (
        <p className="text-muted-foreground">Nothing to set on this node.</p>
      )}
      {selected.params.map((param) => (
        <label key={param.name} className="mb-2 block">
          <span className="mb-0.5 block text-muted-foreground">
            {param.name}
          </span>
          {param.options ? (
            <select
              className={FIELD}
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
            <input
              key={`${selected.title}.${String(param.value)}`}
              className={FIELD}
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
                const blank = numeric && (!text.trim() || Number.isNaN(value));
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
    </div>
  );
}

export const parametersExtension = paneExtension('parameters', {
  title: 'Parameters',
  icon: SlidersHorizontal,
  Visual: Parameters,
});

registerWorkspaceExtension(parametersExtension);
