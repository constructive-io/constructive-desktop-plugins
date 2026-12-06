import type { PluginHost } from '@constructive-desktop/plugin-sdk';
import WorkspaceScreen from '@constructive-desktop/plugin-workspace/screen';
import { buildingExtension } from './extension.tsx';
export default function BuildingStudioScreen({ host }: { host?: PluginHost }) {
  return (
    <WorkspaceScreen
      host={host}
      extensions={[buildingExtension]}
      initialLayout="building-studio"
    />
  );
}
