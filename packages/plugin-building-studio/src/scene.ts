import { compileScene, type CompiledScene, type Result } from '@vim3d/core';
import {
  type Building,
  footprint,
  offset,
  openings,
  type Point,
  roofHeight,
  roofOf,
  SILL,
  SLAB,
  windowHeight,
} from './model.ts';

const json = JSON.stringify;
function solid(
  name: string,
  points: Point[],
  base: number,
  height: number,
  color: string
) {
  return [
    `node /geo/${name} geo:extrude`,
    `set /geo/${name}/footprint ${json(points)}`,
    `set /geo/${name}/base ${base}`,
    `set /geo/${name}/height ${height}`,
    'add geo',
    `name ${name}`,
    `diffuse ${color} 1`,
    `ambient ${color
      .split(' ')
      .map((c) => Number(c) * 0.45)
      .join(' ')} 1`,
    `connect /geo/${name}/geometry /obj/${name}/geometry`,
  ];
}

// Every window of the building as one mesh of flat panes, just proud of the
// wall and drawn on both faces so they show from any side.
function glass(b: Building) {
  const positions: number[] = [];
  const indices: number[] = [];
  const [w, h] = [b.windowWidth / 2, windowHeight(b)];
  const panes = openings(b);
  for (let floor = 0; floor < b.floors; floor++)
    for (const { at, along, out } of panes) {
      const n = positions.length / 3;
      const y = floor * b.floorHeight + SILL;
      const [x, z] = [at[0] + out[0] * 0.05, at[1] + out[1] * 0.05];
      for (const [s, dy] of [
        [-w, 0],
        [w, 0],
        [w, h],
        [-w, h],
      ])
        positions.push(x + along[0] * s, y + dy, z + along[1] * s);
      indices.push(n, n + 1, n + 2, n, n + 2, n + 3);
      indices.push(n, n + 2, n + 1, n, n + 3, n + 2);
    }
  return positions.length
    ? [
        'node /geo/windows geo:mesh',
        `set /geo/windows/positions ${json(positions.map((v) => Math.round(v * 1000) / 1000))}`,
        `set /geo/windows/indices ${json(indices)}`,
        'add geo',
        'name windows',
        'diffuse 0.16 0.3 0.42 1',
        'ambient 0.2 0.32 0.42 1',
        'connect /geo/windows/geometry /obj/windows/geometry',
      ]
    : [];
}

// The building as plain Vim3D scene text, made only of published geometry
// nodes: an extruded body, a slab line per floor, one window mesh and a roof.
export function sceneText(b: Building): string {
  const plan = footprint(b);
  const top = b.floors * b.floorHeight;
  const reach = Math.max(b.width, b.depth, top);
  const site = reach * 0.9 + 6;
  const roof = roofOf(b);
  return [
    ...solid(
      'site',
      [
        [-site, -site],
        [site, -site],
        [site, site],
        [-site, site],
      ],
      -0.2,
      0.2,
      '0.82 0.84 0.8'
    ),
    ...solid('body', plan, 0, top, '0.93 0.9 0.84'),
    ...Array.from({ length: b.floors + 1 }, (_, n) =>
      solid(
        `slab${n}`,
        offset(plan, 0.12),
        n === 0 ? 0 : n * b.floorHeight - SLAB,
        // The roof slab stands just above the body so the two never share a face.
        n === b.floors ? SLAB + 0.15 : SLAB,
        '0.62 0.6 0.57'
      )
    ).flat(),
    ...glass(b),
    ...(roof === 'flat'
      ? []
      : [
          `node /geo/roof geo:${roof}`,
          `set /geo/roof/width ${b.width}`,
          `set /geo/roof/depth ${b.depth}`,
          `set /geo/roof/height ${roofHeight(b)}`,
          'set /geo/roof/overhang 0.4',
          'add geo',
          'name roof',
          `position 0 ${top} 0`,
          'diffuse 0.55 0.3 0.24 1',
          'connect /geo/roof/geometry /obj/roof/geometry',
        ]),
    'add light',
    'name sun',
    'light directional',
    'rotate 127 -0.7 0.4 0',
    `position ${-reach} ${reach * 2} ${reach * 1.2}`,
    'add cam',
    'name overview',
    `position ${reach * 1.5} ${top * 0.7 + reach * 0.8} ${-reach * 1.7}`,
    `camera lookat 0 ${top / 2} 0`,
    'view camera overview',
  ].join('\n');
}
export const compileBuilding = (b: Building): Result<CompiledScene> =>
  compileScene({ path: 'building.vim3d', text: sceneText(b) });
