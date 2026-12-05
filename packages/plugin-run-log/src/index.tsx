import type { PaneProps } from '@constructive-desktop/plugin-workspace/kit';
import {
  paneExtension,
  registerWorkspaceExtension,
} from '@constructive-desktop/plugin-workspace/registry';
import { ListChecks } from 'lucide-react';
import {
  EmptyState,
  Panel,
  ToneBadge,
} from '@constructive-io/ui/workspace-kit';

// Every command that printed something or was refused, newest first: runs of
// the flow and their values, and the reason a command did not go through.
function RunLog({ store }: PaneProps) {
  const entries = store
    .log()
    .filter((entry) => entry.output)
    .reverse();
  if (!entries.length)
    return (
      <EmptyState
        icon={ListChecks}
        title="No results yet"
        description="Run the flow to see its output here. Commands that print results appear here too."
      />
    );
  return (
    <div className="min-h-0 flex-1 space-y-3 overflow-auto p-3 text-xs">
      {entries.map((entry, index) => (
        <Panel
          key={entries.length - index}
          title={entry.command.name}
          description={entry.source}
          actions={
            <ToneBadge tone={entry.ok ? 'success' : 'danger'}>
              {entry.ok ? 'Success' : 'Not completed'}
            </ToneBadge>
          }
        >
          <pre className="overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-5">
            {entry.output}
          </pre>
        </Panel>
      ))}
    </div>
  );
}

export const runLogExtension = paneExtension('run-log', {
  title: 'Run log',
  icon: ListChecks,
  Visual: RunLog,
});

registerWorkspaceExtension(runLogExtension);
