import type { CommandSpec } from './commands.ts';
import type { Layout } from './layouts.ts';
import type { PaneDefinition } from './panes/panes.tsx';

// What another plugin adds to the workspace. Everything it adds is named
// `<id>.*`, so two extensions cannot take each other's words.
export type WorkspaceExtension = {
  id: string;
  // Pane kinds, keyed `<id>.<kind>`.
  panes?: Record<string, PaneDefinition>;
  commands?: CommandSpec[];
  layouts?: Record<string, Layout>;
};
