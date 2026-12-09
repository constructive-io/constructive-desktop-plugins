import { defineDesktopPlugin } from '@constructive-desktop/plugin-sdk';
import { HardDrive } from 'lucide-react';
import { lazy } from 'react';

export const storagePlugin = defineDesktopPlugin({
  id: 'storage',
  title: 'Storage',
  icon: HardDrive,
  description: 'Buckets and files of a database.',
  Screen: lazy(() => import('./storage-screen')),
});
