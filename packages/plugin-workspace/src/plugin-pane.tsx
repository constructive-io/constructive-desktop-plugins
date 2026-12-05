import type {
  DesktopPlugin,
  PluginHost,
} from '@constructive-desktop/plugin-sdk';
import {
  Component,
  createContext,
  type ReactNode,
  Suspense,
  useContext,
} from 'react';

import type { WorkspaceExtension } from './extension.ts';
import { paneExtension } from './registry.ts';

class Boundary extends Component<
  { title: string; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? (
      <p role="alert" className="p-3 text-xs text-muted-foreground">
        {this.props.title} could not open. Close this pane and open it again.
      </p>
    ) : (
      this.props.children
    );
  }
}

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
        <p className="p-3 text-xs text-muted-foreground">
          {title} opens inside Desktop.
        </p>
      );
    return (
      <Boundary title={title}>
        <Suspense
          fallback={
            <p role="status" className="p-3 text-xs text-muted-foreground">
              Opening {title}…
            </p>
          }
        >
          <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
            <Screen host={host} />
          </div>
        </Suspense>
      </Boundary>
    );
  }
  return {
    ...paneExtension(plugin.id, { title, icon, Visual }),
    workspaceVersion: (plugin as { workspaceVersion?: number })
      .workspaceVersion,
  };
}
