import { defineDesktopPlugin } from '@constructive-desktop/plugin-sdk';
import { ReceiptText } from 'lucide-react';
import { lazy } from 'react';

export const platformBillingPlugin = defineDesktopPlugin({
  id: 'platform-billing',
  title: 'Platform billing',
  icon: ReceiptText,
  description: 'Revenue, customers, and platform usage for the platform operator.',
  Screen: lazy(() => import('./billing-screen')),
});

// Offered to the Workspace plugin as a pane, if that plugin is installed. The
// list is shared through globalThis so this package does not depend on it.
const offers = Symbol.for('constructive-desktop.workspace-offers');
((globalThis as { [offers]?: unknown[] })[offers] ??= []).push(platformBillingPlugin);
