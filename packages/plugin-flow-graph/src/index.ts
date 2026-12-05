import { registerWorkspaceExtension } from '@constructive-desktop/plugin-workspace/registry';

import { graphExtension } from './extension.tsx';

export { graphExtension };

registerWorkspaceExtension(graphExtension);
