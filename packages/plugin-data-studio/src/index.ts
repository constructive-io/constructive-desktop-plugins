import { defineDesktopPlugin } from '@constructive-desktop/plugin-sdk';
import { Database } from 'lucide-react';
import { lazy } from 'react';

import { registerWorkspaceExtension } from '@constructive-desktop/plugin-workspace/registry';

import { dataExtension } from './extension.tsx';

export { dataExtension };

export const dataStudioPlugin = defineDesktopPlugin({
  id: 'data-studio',
  title: 'Data studio',
  icon: Database,
  description:
    'Experimental: a table browser built from Workspace panes and commands.',
  Screen: lazy(() => import('./data-studio-screen.tsx')),
});

// Its panes and commands also work inside the Workspace plugin.
registerWorkspaceExtension(dataExtension);
