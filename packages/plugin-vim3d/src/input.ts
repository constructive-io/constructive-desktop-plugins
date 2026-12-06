import type { Vim3DEditRequest, Vim3DEditResult } from '@vim3d/threejs';
import type { WorkspaceStore } from '@constructive-desktop/plugin-workspace/kit';

// Controls request edits; only Workspace's command registry changes data.
// Kept independent of React/WebGL so the real edit + undo path is testable.
export function editRequest(
  store: WorkspaceStore,
  target: string,
  request: Vim3DEditRequest,
  insert: () => void
): Vim3DEditResult {
  if (request.action === 'insert') {
    queueMicrotask(insert);
    return { ok: true };
  }
  if (request.action === 'move' || request.action === 'rotate')
    return { ok: true };
  const angle = request.action === 'nudge' ? Math.hypot(...request.delta) : 0;
  if (request.action === 'nudge' && angle === 0) return { ok: true };
  const result =
    request.action === 'undo' || request.action === 'redo'
      ? store.runLine(request.action, { source: 'vim3d' })
      : store.dispatch(
          {
            name: request.action === 'reseed' ? 'vim3d.reseed' : 'vim3d.edit',
            args: {
              target,
              ...(request.path ? { path: request.path } : {}),
              ...(request.action === 'nudge'
                ? {
                    line:
                      request.mode === 'move'
                        ? `m ${request.delta.join(' ')}`
                        : `rotate ${angle} ${request.delta.map((n) => n / angle).join(' ')}`,
                  }
                : {}),
            },
          },
          { source: 'vim3d' }
        );
  return result.ok === false
    ? { ok: false, error: result.error.message }
    : { ok: true };
}
