import { defineDesktopPlugin } from '@constructive-desktop/plugin-sdk';
import { registerWorkspaceExtension } from '@constructive-desktop/plugin-workspace/registry';
import { Box } from 'lucide-react';
import { lazy } from 'react';
import { c3dExtension } from './extension.tsx';
export { c3dExtension };
export const c3dPlugin = defineDesktopPlugin({
  id: 'c3d',
  title: 'Constructive 3D',
  icon: Box,
  description:
    'Edit a 3D scene in a pane. Save it together with the whole workspace.',
  Screen: lazy(() => import('./screen.tsx')),
});
registerWorkspaceExtension(c3dExtension);
