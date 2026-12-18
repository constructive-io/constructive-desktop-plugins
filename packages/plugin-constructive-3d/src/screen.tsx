import type { PluginHost } from '@constructive-desktop/plugin-sdk';
import WorkspaceScreen from '@constructive-desktop/plugin-workspace/screen';
import { graphExtension } from '@constructive-desktop/plugin-flow-graph';
import { c3dExtension } from './extension.tsx';

export default function Constructive3DScreen({ host }: { host?: PluginHost }) {
  return (
    <WorkspaceScreen
      host={host}
      extensions={[c3dExtension, graphExtension]}
      initialLayout="c3d"
    />
  );
}
