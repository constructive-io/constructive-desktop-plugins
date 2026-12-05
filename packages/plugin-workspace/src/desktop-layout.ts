import type { WorkspaceExtension } from './extension.ts';
import { paneExtension } from './registry.ts';
import type { PaneDefinition } from './panes/panes.tsx';

// Content stays in the host. Only pane placement is part of the workspace
// graph, so saves, undo and redo cannot serialize chat/project state.
export function desktopExtension(
  surfaces: { id: string; pane: PaneDefinition }[],
  width: number
): WorkspaceExtension {
  const extensions = surfaces.map(({ id, pane }) =>
    paneExtension(`desktop.${id}`, { ...pane, surfaceId: id })
  );
  return {
    id: 'desktop',
    panes: Object.assign({}, ...extensions.map((entry) => entry.panes)),
    commands: extensions.flatMap((entry) => entry.commands ?? []),
    layouts: {
      desktop: {
        summary: 'Desktop’s live project sidebar, chat and tools.',
        script: [
          'desktop.sidebar',
          'desktop.chat',
          'desktop.tools',
          `resize /split1 300,${Math.max(320, width - 642)},340`,
          'desktop.chat',
        ],
      },
    },
  };
}
