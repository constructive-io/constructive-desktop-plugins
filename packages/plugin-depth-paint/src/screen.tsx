import type { PluginHost } from '@constructive-desktop/plugin-sdk';
import WorkspaceScreen from '@constructive-desktop/plugin-workspace/screen';
import { depthExtension } from './extension.tsx';
export default function DepthPaintScreen({ host }: { host?: PluginHost }) {
  return (
    <WorkspaceScreen
      host={host}
      extensions={[depthExtension]}
      initialLayout="depth-paint"
    />
  );
}
