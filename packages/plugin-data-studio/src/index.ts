import { defineDesktopPlugin } from '@constructive-desktop/plugin-sdk';
import { Database } from 'lucide-react';
import { lazy } from 'react';

export { dataExtension } from './extension.tsx';

export const dataStudioPlugin = defineDesktopPlugin({
  id: 'data-studio',
  title: 'Data studio',
  icon: Database,
  description:
    'Experimental: a table browser built from Workspace panes and commands.',
  Screen: lazy(() => import('./data-studio-screen.tsx')),
});
