import type { PaneProps } from '@constructive-desktop/plugin-workspace/kit';
import {
  paneExtension,
  registerWorkspaceExtension,
} from '@constructive-desktop/plugin-workspace/registry';
import { ScanSearch } from 'lucide-react';

const HEAD = 'mb-0.5 mt-2 text-muted-foreground';

// Read-only: where the selected node gets its inputs, what it last produced,
// and how it is stored.
function Inspector({ store }: PaneProps) {
  const selected = store.selection();
  if (!selected)
    return (
      <p className="p-3 text-xs text-muted-foreground">
        Select a node to inspect it.
      </p>
    );
  return (
    <div className="min-h-0 flex-1 overflow-auto p-2 text-xs">
      <p className="font-medium">
        {selected.title}{' '}
        <span className="font-normal text-muted-foreground">
          {selected.type}
        </span>
      </p>
      <p className={HEAD}>Output</p>
      <pre className="font-mono text-primary">
        {selected.output === null
          ? 'Not run since the last change.'
          : JSON.stringify(selected.output)}
      </pre>
      <p className={HEAD}>Inputs</p>
      {selected.inputs.length === 0 && <p>None.</p>}
      {selected.inputs.map((input) => (
        <p key={input.name} className="font-mono">
          {input.name} ← {input.from ?? 'not wired'}
        </p>
      ))}
      <p className={HEAD}>Stored as</p>
      <pre className="whitespace-pre-wrap font-mono text-[11px] leading-4">
        {JSON.stringify(selected.source, null, 2)}
      </pre>
    </div>
  );
}

export const inspectorExtension = paneExtension('inspector', {
  title: 'Inspector',
  icon: ScanSearch,
  Visual: Inspector,
});

registerWorkspaceExtension(inspectorExtension);
