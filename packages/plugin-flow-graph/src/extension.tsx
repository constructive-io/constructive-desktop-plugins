import type { WorkspaceExtension } from '@constructive-desktop/plugin-workspace/kit';
import { Workflow } from 'lucide-react';

import { Canvas } from './canvas.tsx';
import {
  CANVAS,
  flowOf,
  graphCommands,
  graphLayouts,
  graphSelection,
  ID,
} from './commands.ts';
import { nodeDefinitions } from './nodes.ts';

// A flow canvas, the `graph.*` commands that are the only way the flow
// changes, and the selected node, offered to whatever pane wants to show it.
export const graphExtension: WorkspaceExtension = {
  id: ID,
  panes: {
    [CANVAS]: {
      title: 'Flow graph',
      icon: Workflow,
      Visual: Canvas,
      text: ({ store }) =>
        JSON.stringify(flowOf(store.getSnapshot()).graph, null, 2),
    },
  },
  commands: graphCommands,
  layouts: graphLayouts,
  selection: graphSelection,
  definitions: nodeDefinitions,
};
