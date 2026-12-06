import type { WorkspaceExtension } from '@constructive-desktop/plugin-workspace/kit';
import {
  buildingCommands,
  buildingDefinitions,
  buildingLayouts,
  buildingSelection,
} from './commands.ts';
import { buildingPanes } from './panes.tsx';
export const buildingExtension: WorkspaceExtension = {
  id: 'building',
  panes: buildingPanes,
  commands: buildingCommands,
  layouts: buildingLayouts,
  definitions: buildingDefinitions,
  selection: buildingSelection,
};
