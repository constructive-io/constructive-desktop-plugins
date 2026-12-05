import type {
  DesktopPlugin,
  PluginHost,
} from '@constructive-desktop/plugin-sdk';
import { createContext, Suspense, useContext } from 'react';

import type { WorkspaceExtension } from './extension.ts';
import { paneExtension } from './registry.ts';
import { EmptyState } from '@constructive-io/ui/workspace-kit';
import { AppWindow, LoaderCircle } from 'lucide-react';

// A whole Desktop plugin as one pane: its screen, unchanged, on the host the
// workspace itself was given.
// The host Desktop gave the Workspace screen, handed on to the plugin screens
// in its panes.
export const PaneHost = createContext<PluginHost | null>(null);

export function pluginExtension(plugin: DesktopPlugin): WorkspaceExtension {
  const { Screen, title, icon } = plugin;
  function Visual() {
    const host = useContext(PaneHost);
    if (!host)
      return (
        <EmptyState
          icon={AppWindow}
          title={`Open ${title} in Desktop`}
          description="This pane needs a Desktop connection. The rest of your workspace is ready to use."
        />
      );
    return (
      <Suspense
        fallback={
          <div role="status" aria-live="polite">
            <EmptyState
              icon={LoaderCircle}
              title={`Opening ${title}…`}
              description="Getting this pane ready. Your workspace will stay in place."
            />
          </div>
        }
      >
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          <Screen host={host} />
        </div>
      </Suspense>
    );
  }
  return {
    ...paneExtension(plugin.id, { title, icon, Visual }),
    workspaceVersion: (plugin as { workspaceVersion?: number })
      .workspaceVersion,
  };
}
