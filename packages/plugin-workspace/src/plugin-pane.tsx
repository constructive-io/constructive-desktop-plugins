import {
  type DesktopPlugin,
  usePluginHost,
} from '@constructive-desktop/plugin-sdk';
import { Component, type ReactNode, Suspense } from 'react';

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
export function pluginExtension(plugin: DesktopPlugin): WorkspaceExtension {
  const { Screen, title, icon } = plugin;
  function Visual() {
    const host = usePluginHost();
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
  return paneExtension(plugin.id, {
    title,
    icon,
    Visual,
    text: () => `${title} has no text view. Switch this pane to visual.`,
  });
}
