import type { WorkspaceExtension } from './extension.ts';
import {
  allPanes,
  insertPane,
  parentScope,
  type WorkspaceState,
} from './model.ts';
import type { PaneDefinition } from './panes/panes.tsx';

// Extensions that plugins register when their module loads. The workspace
// screen reads this list, so a plugin installed next to it shows up in the
// workspace without the workspace knowing its name.
const registered = new Map<string, WorkspaceExtension>();

export function registerWorkspaceExtension(extension: WorkspaceExtension) {
  registered.set(extension.id, extension);
}

export function registeredExtensions(): WorkspaceExtension[] {
  return [...registered.values()];
}

// The smallest extension: one pane kind, `<id>.screen`, and the command
// `<id>.open` (short word `<id>`) that shows it.
export function paneExtension(
  id: string,
  pane: PaneDefinition
): WorkspaceExtension {
  const kind = `${id}.screen`;
  return {
    id,
    panes: { [kind]: pane },
    commands: [
      {
        name: `${id}.open`,
        aliases: [id],
        summary: `Show ${pane.title} in a pane.`,
        mutates: true,
        args: {
          properties: {
            side: {
              type: 'string',
              enum: ['left', 'right', 'up', 'down'],
              description: 'Default: right.',
            },
            name: {
              type: 'string',
              description: 'Name of the pane. A named pane is a new one.',
            },
          },
        },
        run: (state: WorkspaceState, args) => {
          const open =
            !args.name &&
            allPanes(state.graph).find(
              (entry) =>
                entry.kind === kind &&
                parentScope(entry.address) === state.view.scope
            );
          if (open)
            return { ...state, view: { ...state.view, focus: open.address } };
          return insertPane(state, null, args.side ?? 'right', {
            kind,
            name: args.name ?? id,
          });
        },
      },
    ],
  };
}
