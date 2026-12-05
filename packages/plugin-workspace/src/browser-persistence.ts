import type { WorkspacePersistence } from './store.ts';

// Native Desktop surfaces are unavailable in a normal Workspace tab. Keep
// their layouts separate, including when both use the same project and name.
export function browserPersistence(
  projectId?: string,
  presentation: 'tab' | 'window' = 'tab',
  storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage
): WorkspacePersistence {
  const namespace =
    presentation === 'window' ? 'workspace-window' : 'workspace-panes';
  const prefix = `${namespace}:${projectId ? `${projectId}:` : ''}`;
  return {
    save: (name, json) => storage.setItem(prefix + name, json),
    load: (name) => storage.getItem(prefix + name),
    list: () =>
      Object.keys(storage)
        .filter((key) => key.startsWith(prefix))
        .map((key) => key.slice(prefix.length))
        .sort(),
  };
}
