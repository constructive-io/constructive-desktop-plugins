import type { WorkspaceExtension } from '@constructive-desktop/plugin-workspace/kit';
import {
  depthCommands,
  depthDefinitions,
  depthLayouts,
  depthTransient,
} from './commands.ts';
import { depthPanes } from './panes.tsx';
export const depthExtension: WorkspaceExtension = {
  id: 'depth',
  panes: depthPanes,
  commands: depthCommands,
  layouts: depthLayouts,
  definitions: depthDefinitions,
  transient: depthTransient,
};
