import { defineDesktopPlugin } from '@constructive-desktop/plugin-sdk';
import { Workflow } from 'lucide-react';
import { lazy } from 'react';

export const flowsPlugin = defineDesktopPlugin({
  id: 'flows',
  title: 'Flows',
  icon: Workflow,
  description: 'Open, edit, and run flow graphs.',
  Screen: lazy(() => import('./flows-screen')),
});
