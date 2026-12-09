import type { CommandSpec } from './commands.ts';
import {
  emptyState,
  FOLDER,
  WorkspaceError,
  type WorkspaceState,
} from './model.ts';

// Each layout is a script of terminal lines. Building a layout is replaying
// its commands on an empty workspace, so layouts need no code of their own.
export type Layout = { summary: string; script: string[] };
export const LAYOUTS: Record<string, Layout> = {
  ide: {
    summary:
      'Explorer, two editors, two terminals in different folders, chat and changes.',
    script: [
      'insert right explorer --cwd /workspace --name explorer',
      'open apps/web/src/app.tsx',
      'open /workspace/packages/db/schema.sql --side right',
      'insert right chat --name chat',
      'split column changes --cwd /workspace --name changes',
      'focus /app-tsx',
      'split column terminal --cwd /workspace/apps/web --name web',
      'split row terminal --cwd /workspace/packages/db --name db',
      'resize /split1 2,5,4,3',
      'resize /split3 3,2',
      'focus /app-tsx',
    ],
  },
  follow: {
    summary:
      'Explorer, editor tabs, and two followers of the active process: properties and source.',
    script: [
      'insert right explorer --cwd /workspace --name explorer',
      'open apps/web/src/app.tsx',
      'open /workspace/packages/db/schema.sql',
      'insert right properties --name properties',
      'split column editor --name source --follow active',
      'resize /split1 2,5,3',
      'focus /app-tsx',
    ],
  },
  review: {
    summary:
      'Changes on the left, the file as code and as text side by side, chat below.',
    script: [
      'insert right changes --cwd /workspace --name changes',
      'open /workspace/apps/web/src/orders.tsx',
      'insert right editor --resource file:/workspace/apps/web/src/orders.tsx --cwd /workspace/apps/web/src --renderer terminal --name orders-text',
      'focus /orders-tsx',
      'split column chat --name review-chat',
      'resize /split1 1,3,3',
      'focus /orders-tsx',
    ],
  },
  debug: {
    summary:
      'Editor on top, a group of three servers below, preview and command log on the right.',
    script: [
      'open /workspace/apps/api/src/server.ts',
      'split column terminal --cwd /workspace/apps/api --name api',
      'split row terminal --cwd /workspace/apps/web --name web',
      'split row terminal --cwd /workspace/packages/db --name db',
      'group /split2 --name servers',
      'focus /server-ts',
      'insert right preview --resource url:http://localhost:3000 --name preview',
      'split column log --name log',
      'resize /split1 3,2',
      'focus /server-ts',
    ],
  },
  grid: {
    summary: 'Four terminals, each in its own folder.',
    script: [
      'insert right terminal --cwd /workspace --name main',
      'split row terminal --cwd /workspace/apps/web --name web',
      'split column terminal --cwd /workspace/packages/db --name db',
      'focus /main',
      'split column terminal --cwd /workspace/apps/api --name api',
      'focus /main',
    ],
  },
  zen: {
    summary: 'One editor.',
    script: ['open /workspace/README.md'],
  },
};

export const layoutCommandFor = (
  layouts: Record<string, Layout>
): CommandSpec => ({
  name: 'workspace.layout',
  aliases: ['layout'],
  summary: 'Replace the workspace with a named layout.',
  positional: ['name'],
  mutates: true,
  args: {
    required: ['name'],
    properties: { name: { type: 'string', enum: Object.keys(layouts) } },
  },
  run: (current, args, ctx) => {
    const layout = layouts[args.name];
    if (!layout)
      throw new WorkspaceError('not_found', `No layout "${args.name}".`);
    return layout.script.reduce<WorkspaceState>(
      (state, line) => ctx.run(state, line),
      // A layout replaces the panes and keeps the rest: the keys, the types
      // and what the extensions keep and show.
      {
        graph: {
          ...emptyState().graph,
          nodes: [
            ...emptyState().graph.nodes,
            ...current.graph.nodes.filter((node) => node.type === FOLDER),
          ],
          ...(current.graph.definitions
            ? { definitions: current.graph.definitions }
            : {}),
        },
        view: { ...current.view, ...emptyState().view },
      }
    );
  },
});

export const layoutCommand = layoutCommandFor(LAYOUTS);
