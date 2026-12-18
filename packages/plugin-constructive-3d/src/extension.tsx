import { Box } from 'lucide-react';
import type { WorkspaceExtension } from '@constructive-desktop/plugin-workspace/kit';
import { Constructive3DPane } from './pane.tsx';
import { KIND, initializeScene, sceneOf, c3dCommands } from './state.ts';

export const c3dExtension: WorkspaceExtension = {
  id: 'c3d',
  panes: {
    [KIND]: {
      title: 'Constructive 3D',
      icon: Box,
      Visual: Constructive3DPane,
      initialize: initializeScene,
      text: ({ store, pane }) =>
        JSON.stringify(sceneOf(store.getSnapshot(), pane), null, 2),
    },
  },
  commands: c3dCommands,
  layouts: {
    c3d: {
      summary: 'Constructive3D editor with scene and workspace commands.',
      script: ['c3d'],
    },
  },
};
