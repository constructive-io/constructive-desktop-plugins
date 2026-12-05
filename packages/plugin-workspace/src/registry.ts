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
// One list for the whole app, kept on globalThis under a well-known symbol. A
// plugin that does not depend on this package can still add itself to it:
//   (globalThis[Symbol.for('constructive-desktop.workspace-offers')] ??= []).push(plugin)
// An offer is a WorkspaceExtension, or a Desktop plugin to show as one pane.
const OFFERS = Symbol.for('constructive-desktop.workspace-offers');

export type WorkspaceOffer = { id: string; workspaceVersion?: number };

export function workspaceOffers(): WorkspaceOffer[] {
  const scope = globalThis as { [OFFERS]?: WorkspaceOffer[] };
  return (scope[OFFERS] ??= []);
}

export function registerWorkspaceExtension(extension: WorkspaceExtension) {
  workspaceOffers().push(extension);
}

// An extension with one pane, opened by the extension's own word. There is at
// most one of it: running the word again goes to the pane that is open.
export function paneExtension(
  id: string,
  pane: PaneDefinition
): WorkspaceExtension {
  const kind = `${id}.screen`;
  return {
    id,
    panes: { [kind]: { ...pane, single: true } },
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
          },
        },
        run: (state: WorkspaceState, args) => {
          const open = allPanes(state.graph).find(
            (entry) => entry.kind === kind
          );
          if (open)
            return {
              ...state,
              view: {
                ...state.view,
                scope: parentScope(open.address),
                focus: open.address,
              },
            };
          return insertPane(state, null, args.side ?? 'right', {
            kind,
            name: id,
          });
        },
      },
    ],
  };
}
