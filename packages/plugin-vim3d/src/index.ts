import { defineDesktopPlugin } from '@constructive-desktop/plugin-sdk';
import { registerWorkspaceExtension } from '@constructive-desktop/plugin-workspace/registry';
import { Box } from 'lucide-react';
import { lazy } from 'react';
import { vim3dExtension } from './extension.tsx';
export { vim3dExtension };
export const vim3dPlugin = defineDesktopPlugin({
  id: 'vim3d',
  title: 'Vim3D',
  icon: Box,
  description:
    'Edit a 3D scene in a pane. Save it together with the whole workspace.',
  Screen: lazy(() => import('./screen.tsx')),
});
registerWorkspaceExtension(vim3dExtension);
