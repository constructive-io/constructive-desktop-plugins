import { defineDesktopPlugin } from '@constructive-desktop/plugin-sdk';
import { pluginExtension } from '@constructive-desktop/plugin-workspace/plugin';
import { registerWorkspaceExtension } from '@constructive-desktop/plugin-workspace/registry';
import { ReceiptText } from 'lucide-react';
import { lazy } from 'react';

export const platformBillingPlugin = defineDesktopPlugin({
  id: 'platform-billing',
  title: 'Platform billing',
  icon: ReceiptText,
  description: 'Revenue, subscriptions, and platform usage per database.',
  Screen: lazy(() => import('./billing-screen')),
});

// Also offered as a pane inside the Workspace plugin.
registerWorkspaceExtension(pluginExtension(platformBillingPlugin));
