import { defineDesktopPlugin } from '@constructive-desktop/plugin-sdk';
import { registerWorkspaceExtension } from '@constructive-desktop/plugin-workspace/registry';
import { Paintbrush } from 'lucide-react';
import { lazy } from 'react';
import { depthExtension } from './extension.tsx';
export { depthExtension };
export const depthPaintPlugin = defineDesktopPlugin({
  id: 'depth-paint',
  title: 'Depth paint',
  icon: Paintbrush,
  description:
    'Experimental: paint numeric depth maps and project them into Constructive3D.',
  Screen: lazy(() => import('./screen.tsx')),
});
registerWorkspaceExtension(depthExtension);
