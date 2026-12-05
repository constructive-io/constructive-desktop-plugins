import type { PaneProps } from '@constructive-desktop/plugin-workspace/kit';
import {
  paneExtension,
  registerWorkspaceExtension,
} from '@constructive-desktop/plugin-workspace/registry';
import { ScanSearch } from 'lucide-react';
import {
  EmptyState,
  KeyValueList,
  Panel,
} from '@constructive-io/ui/workspace-kit';

// Read-only: where the selected node gets its inputs, what it last produced,
// and how it is stored.
function Inspector({ store }: PaneProps) {
  const selected = store.selection();
  if (!selected)
    return (
      <EmptyState
        icon={ScanSearch}
        title="Nothing to inspect yet"
        description="Select a node to see its inputs, output, and saved definition."
      />
    );
  return (
    <div className="min-h-0 flex-1 space-y-3 overflow-auto p-3 text-xs">
      <Panel title={selected.title} description={selected.type}>
        <p className="mb-2 text-xs font-medium text-muted-foreground">Output</p>
        <pre className="overflow-auto rounded-md bg-muted/50 p-2 font-mono text-primary">
          {selected.output === null
            ? 'Not run since the last change.'
            : JSON.stringify(selected.output)}
        </pre>
        <p className="mb-1 mt-4 text-xs font-medium text-muted-foreground">
          Inputs
        </p>
        {selected.inputs.length === 0 && (
          <p className="text-muted-foreground">This node has no inputs.</p>
        )}
        <KeyValueList
          items={selected.inputs.map((input) => ({
            key: input.name,
            label: input.name,
            value: input.from ?? 'Not connected',
          }))}
        />
      </Panel>
      <Panel title="Saved definition">
        <pre className="overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/40 p-2 font-mono text-[11px] leading-5">
          {JSON.stringify(selected.source, null, 2)}
        </pre>
      </Panel>
    </div>
  );
}

export const inspectorExtension = paneExtension('inspector', {
  title: 'Inspector',
  icon: ScanSearch,
  Visual: Inspector,
});

registerWorkspaceExtension(inspectorExtension);
