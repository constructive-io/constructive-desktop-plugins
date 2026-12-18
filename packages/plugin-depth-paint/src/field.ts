import type { HeightGrid } from '@constructive-3d/core';

export type Point = [number, number];
export type Brush = 'level' | 'raise' | 'lower' | 'flatten' | 'smooth';
export type DepthMap = {
  columns: number;
  rows: number;
  samples: number[];
  low: number;
  high: number;
  radius: number;
  strength: number;
  brush: Brush;
  value: number;
  path: Point[];
};

export const BRUSHES: Brush[] = [
  'level',
  'raise',
  'lower',
  'flatten',
  'smooth',
];
export const clamp = (n: number) => Math.min(1, Math.max(0, n));
export const fit = (n: number, low: number, high: number) =>
  low + n * (high - low);
export const initialMap = (): DepthMap => ({
  columns: 49,
  rows: 49,
  samples: Array(49 * 49).fill(0),
  low: 0,
  high: 6,
  radius: 0.12,
  strength: 0.15,
  brush: 'level',
  value: 0.7,
  path: [],
});

// One placement contract: row-major, row zero at z=-10; no flipped texture UVs.
export function heightGrid(map: DepthMap): HeightGrid {
  return {
    columns: map.columns,
    rows: map.rows,
    extent: [-10, -10, 10, 10],
    heights: map.samples.map((n) => fit(n, map.low, map.high)),
  };
}

export function checkedMap(value: unknown): DepthMap {
  const m = value as DepthMap;
  const finite = (n: unknown): n is number =>
    typeof n === 'number' && Number.isFinite(n);
  const unit = (n: unknown) => finite(n) && n >= 0 && n <= 1;
  if (
    !m ||
    !Number.isInteger(m.columns) ||
    !Number.isInteger(m.rows) ||
    m.columns < 2 ||
    m.columns > 129 ||
    m.rows < 2 ||
    m.rows > 129 ||
    !Array.isArray(m.samples) ||
    m.samples.length !== m.columns * m.rows ||
    !m.samples.every(unit) ||
    !finite(m.low) ||
    !finite(m.high) ||
    m.low >= m.high ||
    Math.abs(m.low) > 100 ||
    Math.abs(m.high) > 100 ||
    !unit(m.radius) ||
    m.radius < 0.01 ||
    !unit(m.strength) ||
    !unit(m.value) ||
    !BRUSHES.includes(m.brush) ||
    !Array.isArray(m.path) ||
    m.path.length > 4096 ||
    !m.path.every((p) => Array.isArray(p) && p.length === 2 && p.every(unit))
  ) {
    throw new Error(
      'Invalid depth map: expected a bounded numeric grid, elevation range and brush.'
    );
  }
  return m;
}

// Interpolate sparse pointer events, then touch only each stamp's bounding box.
// The input is immutable; one complete stroke becomes one Workspace command.
export function paint(map: DepthMap, points: Point[]): DepthMap {
  checkedMap({ ...map, path: points });
  if (!points.length) return map;
  const samples = [...map.samples];
  const flatten =
    map.samples[
      Math.round(points[0][1] * (map.rows - 1)) * map.columns +
        Math.round(points[0][0] * (map.columns - 1))
    ];
  const stamp = ([u, v]: Point) => {
    const x0 = Math.max(0, Math.ceil((u - map.radius) * (map.columns - 1)));
    const x1 = Math.min(
      map.columns - 1,
      Math.floor((u + map.radius) * (map.columns - 1))
    );
    const z0 = Math.max(0, Math.ceil((v - map.radius) * (map.rows - 1)));
    const z1 = Math.min(
      map.rows - 1,
      Math.floor((v + map.radius) * (map.rows - 1))
    );
    const before = map.brush === 'smooth' ? [...samples] : samples;
    for (let z = z0; z <= z1; z++)
      for (let x = x0; x <= x1; x++) {
        const d =
          Math.hypot(x / (map.columns - 1) - u, z / (map.rows - 1) - v) /
          map.radius;
        if (d > 1) continue;
        const i = z * map.columns + x;
        const weight = (1 - d) ** 2 * (3 - 2 * (1 - d)) * map.strength;
        let target = map.brush === 'level' ? map.value : flatten;
        if (map.brush === 'smooth') {
          let sum = 0,
            count = 0;
          for (let dz = -1; dz <= 1; dz++)
            for (let dx = -1; dx <= 1; dx++) {
              if (
                x + dx >= 0 &&
                x + dx < map.columns &&
                z + dz >= 0 &&
                z + dz < map.rows
              ) {
                sum += before[(z + dz) * map.columns + x + dx];
                count++;
              }
            }
          target = sum / count;
        }
        samples[i] = clamp(
          map.brush === 'raise'
            ? samples[i] + weight
            : map.brush === 'lower'
              ? samples[i] - weight
              : samples[i] + (target - samples[i]) * weight
        );
      }
  };
  stamp(points[0]);
  let stamps = 1;
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]];
    const steps = Math.ceil(
      Math.hypot(b[0] - a[0], b[1] - a[1]) / Math.max(map.radius / 3, 1 / 128)
    );
    stamps += steps;
    if (stamps > 8192)
      throw new Error('Stroke is too long; split it into shorter strokes.');
    for (let j = 1; j <= steps; j++)
      stamp([fit(j / steps, a[0], b[0]), fit(j / steps, a[1], b[1])]);
  }
  return { ...map, samples, path: points };
}
