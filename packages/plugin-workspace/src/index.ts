import { defineDesktopPlugin } from '@constructive-desktop/plugin-sdk';
import { LayoutDashboard } from 'lucide-react';
import { lazy } from 'react';

export const workspacePlugin = defineDesktopPlugin({
  id: 'workspace',
  title: 'Workspace',
  icon: LayoutDashboard,
  description: 'Experimental: a workspace of panes driven by commands.',
  Screen: lazy(() => import('./workspace-screen')),
  Window: lazy(() => import('./workspace-window')),
});
