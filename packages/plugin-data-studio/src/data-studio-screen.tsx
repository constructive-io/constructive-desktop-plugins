import type { PluginHost } from '@constructive-desktop/plugin-sdk';
import WorkspaceScreen from '@constructive-desktop/plugin-workspace/screen';

import { dataExtension } from './extension.tsx';

// The screen is the workspace itself, opened with this plugin's panes,
// commands and layouts added.
export default function DataStudioScreen({ host }: { host?: PluginHost }) {
  return (
    <WorkspaceScreen
      host={host}
      extensions={[dataExtension]}
      initialLayout="studio"
    />
  );
}
