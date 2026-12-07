import type { PluginHost } from '@constructive-desktop/plugin-sdk';
import WorkspaceScreen from '@constructive-desktop/plugin-workspace/screen';
import { graphExtension } from '@constructive-desktop/plugin-flow-graph';
import { vim3dExtension } from './extension.tsx';

export default function Vim3DScreen({ host }: { host?: PluginHost }) {
  return (
    <WorkspaceScreen
      host={host}
      extensions={[vim3dExtension, graphExtension]}
      initialLayout="vim3d"
    />
  );
}
