import { registerWorkspaceExtension } from '@constructive-desktop/plugin-workspace/registry';

import { graphExtension } from './extension.tsx';

export { graphExtension };
export { nodeDefinitions, type NodeType, registerNodeType } from './nodes.ts';

registerWorkspaceExtension(graphExtension);
