import { defineDesktopPlugin } from '@constructive-desktop/plugin-sdk';
import { registerWorkspaceExtension } from '@constructive-desktop/plugin-workspace/registry';
import { Building2 } from 'lucide-react';
import { lazy } from 'react';
import { buildingExtension } from './extension.tsx';
export { buildingExtension };
export const buildingStudioPlugin = defineDesktopPlugin({
  id: 'building-studio',
  title: 'Building studio',
  icon: Building2,
  description:
    'Experimental: shape a building and see its floor plan, 3D model and schedule.',
  Screen: lazy(() => import('./screen.tsx')),
});
registerWorkspaceExtension(buildingExtension);
