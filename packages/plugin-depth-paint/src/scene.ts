import {
  compileScene,
  type Result,
  type CompiledScene,
} from '@constructive-3d/core';
import { heightGrid, type DepthMap } from './field.ts';

// Plain scene text is portable; no renderer state is stored alongside the map.
export function sceneText(map: DepthMap): string {
  const vertices = map.path.map(([u, v]) => [u * 20 - 10, 0, v * 20 - 10]);
  return [
    'add /geo/terrain heightfield',
    `set /geo/terrain/grid ${JSON.stringify(heightGrid(map))}`,
    'add geo',
    'name terrain',
    'diffuse 0.15 0.65 0.65 1',
    'ambient 0.12 0.2 0.22 1',
    'connect /geo/terrain/geometry /obj/terrain/geometry',
    ...(vertices.length > 1
      ? [
          'add /geo/stroke drape',
          `set /geo/stroke/feature ${JSON.stringify({ kind: 'curve', vertices })}`,
          'set /geo/stroke/offset 0.06',
          'connect /geo/terrain/heightfield /geo/stroke/heightfield',
          'add geo',
          'name stroke',
          'diffuse 1 0.75 0.15 1',
          'connect /geo/stroke/geometry /obj/stroke/geometry',
        ]
      : []),
    'add light',
    'name key',
    'position -10 20 12',
    'add cam',
    'name overview',
    'position 23 22 -27',
    'camera lookat 0 0 0',
    'view camera overview',
  ].join('\n');
}
export const compileMap = (map: DepthMap): Result<CompiledScene> =>
  compileScene({ path: 'paint.c3d', text: sceneText(map) });
