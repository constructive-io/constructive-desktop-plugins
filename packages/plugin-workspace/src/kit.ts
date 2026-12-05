// What an extension builds on. Nothing here needs React, so an extension's
// commands can be tested without a browser.
export type {
  ArgSchema,
  Command,
  CommandSpec,
  Suggestion,
} from './commands.ts';
export type { Selected, WorkspaceExtension } from './extension.ts';
export { changedPaths, hashOf } from './hash.ts';
export type { Layout } from './layouts.ts';
export {
  allPanes,
  folderOf,
  insertPane,
  type Json,
  layoutOf,
  nodeAt,
  type PaneContext,
  type PaneEntry,
  leaf,
  parentScope,
  type ResourceRef,
  setContext,
  setFolder,
  setView,
  viewOf,
  WorkspaceError,
  type WorkspaceState,
} from './model.ts';
export {
  checkProp,
  linksOf,
  paramsOf,
  type PropDefinition,
  propsOf,
  refOf,
  withProp,
  withRef,
} from './props.ts';
export type { PaneDefinition, PaneProps } from './panes/panes.tsx';
export {
  createWorkspaceStore,
  memoryPersistence,
  type WorkspacePersistence,
  type WorkspaceStore,
} from './store.ts';
export {
  paneExtension,
  registerWorkspaceExtension,
  type WorkspaceOffer,
  workspaceOffers,
} from './registry.ts';
export {
  checkVersions,
  incompatibility,
  OLDEST_SUPPORTED_VERSION,
  type Refusal,
  WORKSPACE_VERSION,
} from './version.ts';
