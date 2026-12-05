import type { PaneProps } from '@constructive-desktop/plugin-workspace/kit';
import {
  paneExtension,
  registerWorkspaceExtension,
} from '@constructive-desktop/plugin-workspace/registry';
import { ListChecks } from 'lucide-react';

// Every command that printed something or was refused, newest first: runs of
// the flow and their values, and the reason a command did not go through.
function RunLog({ store }: PaneProps) {
  const entries = store
    .log()
    .filter((entry) => entry.output)
    .reverse();
  if (!entries.length)
    return (
      <p className="p-3 text-xs text-muted-foreground">
        Results appear here when a command prints something, such as "run".
      </p>
    );
  return (
    <div className="min-h-0 flex-1 overflow-auto p-2 font-mono text-[11px] leading-4">
      {entries.map((entry, index) => (
        <div key={entries.length - index} className="mb-2">
          <p
            className={entry.ok ? 'text-muted-foreground' : 'text-destructive'}
          >
            {entry.ok ? 'ok' : 'refused'} {entry.command.name} · {entry.source}
          </p>
          <pre className="whitespace-pre-wrap">{entry.output}</pre>
        </div>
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
