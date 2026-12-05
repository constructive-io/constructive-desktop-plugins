import type { WorkspaceExtension } from '@constructive-desktop/plugin-workspace/kit';

import { dataCommands, dataLayouts } from './commands.ts';
import { dataPanes } from './panes.tsx';

// Everything this plugin adds to the workspace: four pane kinds, the
// `data.*` commands, and two layouts.
export const dataExtension: WorkspaceExtension = {
  id: 'data',
  panes: dataPanes,
  commands: dataCommands,
  layouts: dataLayouts,
};
