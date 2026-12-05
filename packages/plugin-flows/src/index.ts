import { defineDesktopPlugin } from '@constructive-desktop/plugin-sdk';
import { pluginExtension } from '@constructive-desktop/plugin-workspace/plugin';
import { registerWorkspaceExtension } from '@constructive-desktop/plugin-workspace/registry';
import { Workflow } from 'lucide-react';
import { lazy } from 'react';

export const flowsPlugin = defineDesktopPlugin({
  id: 'flows',
  title: 'Flows',
  icon: Workflow,
  description: 'Open, edit, and run flow graphs.',
  Screen: lazy(() => import('./flows-screen')),
});

// Also offered as a pane inside the Workspace plugin.
registerWorkspaceExtension(pluginExtension(flowsPlugin));
