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

// Offered to the Workspace plugin as a pane, if that plugin is installed. The
// list is shared through globalThis so this package does not depend on it.
const offers = Symbol.for('constructive-desktop.workspace-offers');
((globalThis as { [offers]?: unknown[] })[offers] ??= []).push(flowsPlugin);
