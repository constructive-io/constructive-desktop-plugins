import WorkspaceScreen from '@constructive-desktop/plugin-workspace/screen';

import { dataExtension } from './extension.tsx';

// The screen is the workspace itself, opened with this plugin's panes,
// commands and layouts added.
export default function DataStudioScreen() {
  return (
    <WorkspaceScreen extensions={[dataExtension]} initialLayout="studio" />
  );
}
