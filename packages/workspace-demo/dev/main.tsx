import './dev.css';
// What Desktop's installed-plugin list does: import each plugin. Each one
// registers its panes with the workspace as it loads; nothing here names them
// to the workspace.
import '@constructive-desktop/plugin-data-studio';
import '@constructive-desktop/plugin-flows';
import '@constructive-desktop/plugin-platform-billing';

import {
  type PluginHost,
  PluginHostProvider,
} from '@constructive-desktop/plugin-sdk';
import { workspacePlugin } from '@constructive-desktop/plugin-workspace';
import { Suspense } from 'react';
import { createRoot } from 'react-dom/client';

// Stands in for Desktop's host. There is no backend here, so every list a
// plugin asks for comes back empty.
const empty: unknown = new Proxy(
  {},
  {
    get: (_, key) =>
      key === 'then'
        ? undefined
        : { nodes: [], totalCount: 0, pageInfo: { hasNextPage: false } },
  }
);
const host: PluginHost = {
  project: null,
  graphql: <T,>() => Promise.resolve(empty as T),
};

const { Screen } = workspacePlugin;

createRoot(document.getElementById('root')).render(
  <PluginHostProvider host={host}>
    <Suspense>
      <Screen host={host} />
    </Suspense>
  </PluginHostProvider>
);
