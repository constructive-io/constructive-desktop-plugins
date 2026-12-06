import {
  compileScene,
  fromStorageGraph,
  toStorageGraph,
  type StorageGraph,
} from '@vim3d/core';
import { WorkspaceError } from '@constructive-desktop/plugin-workspace/kit';

export const SAMPLE = `add cube
name block
position -5 0 -5
diffuse 0.28 0.65 0.86 1
ambient 0.16 0.3 0.4 1
add sphere 3
name sphere
position 11 3 0
diffuse 0.95 0.54 0.3 1
ambient 0.4 0.22 0.12 1
add light
name sun
light directional
position -20 35 -30
diffuse 1 1 1 1
add cam
name overview
position 29 23 -37
camera lookat 4 3 0
view camera overview`;

export function compileText(text: string): StorageGraph {
  const result = compileScene({ path: 'scene.vim3d', text });
  if ('diagnostics' in result)
    throw new WorkspaceError(
      'invalid_scene',
      result.diagnostics.map((d) => d.message).join('\n')
    );
  return toStorageGraph(result.value);
}

export function checkScene(graph: StorageGraph): StorageGraph {
  const result = fromStorageGraph(graph);
  if ('diagnostics' in result)
    throw new WorkspaceError(
      'invalid_scene',
      result.diagnostics.map((d) => d.message).join('\n')
    );
  return toStorageGraph(result.value);
}
