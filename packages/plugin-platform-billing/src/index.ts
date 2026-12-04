import { defineDesktopPlugin } from '@constructive-desktop/plugin-sdk';
import { ReceiptText } from 'lucide-react';
import { lazy } from 'react';

export const platformBillingPlugin = defineDesktopPlugin({
  id: 'platform-billing',
  title: 'Platform billing',
  icon: ReceiptText,
  description: 'Revenue, subscriptions, and platform usage per database.',
  Screen: lazy(() => import('./billing-screen')),
});
