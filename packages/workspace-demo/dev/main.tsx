import './dev.css';
// What Desktop's installed-plugin list does: import each plugin. Each one
// registers its panes with the workspace as it loads; nothing here names them
// to the workspace.
import '@constructive-desktop/plugin-building-studio';
import '@constructive-desktop/plugin-data-studio';
import '@constructive-desktop/plugin-depth-paint';
import '@constructive-desktop/plugin-flow-graph';
import '@constructive-desktop/plugin-flows';
import '@constructive-desktop/plugin-inspector';
import '@constructive-desktop/plugin-parameters';
import '@constructive-desktop/plugin-platform-billing';
import '@constructive-desktop/plugin-run-log';
import '@constructive-desktop/plugin-constructive-3d';

import {
  type PluginHost,
  PluginHostProvider,
} from '@constructive-desktop/plugin-sdk';
import { workspacePlugin } from '@constructive-desktop/plugin-workspace';
import { registerWorkspaceExtension } from '@constructive-desktop/plugin-workspace/registry';
import { Suspense } from 'react';
import { createRoot } from 'react-dom/client';

// A layout that puts four separate plugins side by side. It is a script of
// their own commands, so it lives here, where all four are installed.
registerWorkspaceExtension({
  id: 'demo',
  layouts: {
    pipeline: {
      summary: 'A flow canvas with Parameters, Inspector and Run log panes.',
      script: [
        'layout graph',
        'parameters',
        'inspector --side down',
        'focus /commands',
        'run-log --side right',
        'set sizes 3,1 --target /split2',
        'focus /canvas',
      ],
    },
    asset: {
      summary:
        'A subnet with promoted parameters, and its parameter window beside it.',
      script: [
        'layout subnet',
        'parameters',
        'inspector --side down',
        'focus /canvas',
      ],
    },
  },
});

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
  upload: () => Promise.reject(new Error('The demo host has no uploads.')),
};

const { Screen } = workspacePlugin;

createRoot(document.getElementById('root')).render(
  <PluginHostProvider host={host}>
    <Suspense>
      <Screen host={host} />
    </Suspense>
  </PluginHostProvider>
);
