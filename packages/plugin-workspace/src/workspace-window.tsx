import type { PluginScreenProps } from '@constructive-desktop/plugin-sdk';
import { useState } from 'react';

import { desktopExtension } from './desktop-layout.ts';
import WorkspaceScreen from './workspace-screen.tsx';

export default function WorkspaceWindow({ host }: PluginScreenProps) {
  const [extensions] = useState(() =>
    host.shell
      ? [
          desktopExtension(
            host.shell.surfaces.map(({ id, title, icon, Content }) => ({
              id,
              pane: { title, icon, Visual: () => <Content /> },
            })),
            host.shell.width
          ),
        ]
      : []
  );
  if (!host.shell)
    return <p role="alert">Open this view from Desktop’s Workspace tab.</p>;
  return (
    <WorkspaceScreen
      key={host.project?.id ?? 'no-project'}
      host={host}
      extensions={extensions}
      initialLayout="desktop"
      presentation="window"
    />
  );
}
