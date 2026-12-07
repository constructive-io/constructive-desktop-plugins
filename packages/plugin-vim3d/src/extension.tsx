import { Box } from 'lucide-react';
import type { WorkspaceExtension } from '@constructive-desktop/plugin-workspace/kit';
import { Vim3DPane } from './pane.tsx';
import { KIND, initializeScene, sceneOf, vim3dCommands } from './state.ts';

export const vim3dExtension: WorkspaceExtension = {
  id: 'vim3d',
  panes: {
    [KIND]: {
      title: 'Vim3D',
      icon: Box,
      Visual: Vim3DPane,
      initialize: initializeScene,
      text: ({ store, pane }) =>
        JSON.stringify(sceneOf(store.getSnapshot(), pane), null, 2),
    },
  },
  commands: vim3dCommands,
  layouts: {
    vim3d: {
      summary: 'Vim3D editor with scene and workspace commands.',
      script: ['vim3d'],
    },
  },
};
