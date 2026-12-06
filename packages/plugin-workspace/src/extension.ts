import type { NodeDefinition } from '@fbp/spec';

import type { Command, CommandSpec } from './commands.ts';
import type { Layout } from './layouts.ts';
import type { Json, WorkspaceState } from './model.ts';
import type { PaneDefinition } from './panes/panes.tsx';
import type { ParamDefinition } from './subnet.ts';

// What another plugin adds to the workspace. Everything it adds is named
// `<id>.*`, so two extensions cannot take each other's words.
export type WorkspaceExtension = {
  id: string;
  // The Workspace version this was built for (WORKSPACE_VERSION at the time).
  // Workspace refuses one it is not compatible with, and says why.
  workspaceVersion?: number;
  // Pane kinds, keyed `<id>.<kind>`.
  panes?: Record<string, PaneDefinition>;
  commands?: CommandSpec[];
  layouts?: Record<string, Layout>;
  // The types of the nodes it keeps in its folder, as FBP definitions.
  definitions?(): NodeDefinition[];
  // In-flight view-state paths under /workspace/, omitted from saved workspaces
  // and undo/redo snapshots. Live state still lives in the single FBP graph.
  transient?: readonly string[];
  // The thing selected in this extension's panes, if any. Panes of other
  // extensions show and edit it without knowing where it came from.
  selection?(state: WorkspaceState): Selected | null;
};

export type Selected = {
  title: string;
  type: string;
  params: { name: string; value: Json; options?: readonly string[] }[];
  // What each parameter is and how its field is shown: its type, range,
  // label, and the section and row of the window it goes in.
  definitions?: readonly ParamDefinition[];
  inputs: { name: string; from: string | null }[];
  // What it last produced, or null when it has not run.
  output: Json | null;
  source: Json;
  // The command that sets one parameter.
  set(name: string, value: Json): Command;
  // The command that makes one parameter a parameter of the subnet this is
  // in, when it is in one.
  promote?(name: string): Command;
};
