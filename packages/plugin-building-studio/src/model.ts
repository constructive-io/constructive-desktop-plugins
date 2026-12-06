import {
  defineProps,
  type PropsOf,
} from '@constructive-desktop/plugin-workspace/kit';

// A building is a handful of numbers. Everything drawn, counted or exported
// is worked out from them, so a saved workspace holds the idea and nothing
// else. Lengths are metres; the plan lies in X/Z and floors rise along Y.
export const PLANS = ['rectangle', 'l', 'u', 't', 'lsystem'] as const;
export const ROOFS = ['flat', 'gable', 'hip'] as const;
const range = (minimum: number, maximum: number) => ({ minimum, maximum });
export const buildingProps = defineProps([
  { name: 'floors', type: 'integer', default: 6, schema: range(1, 60) },
  { name: 'floorHeight', type: 'number', default: 3.2, schema: range(2.4, 6) },
  { name: 'plan', type: 'string', default: 'l', options: PLANS },
  { name: 'width', type: 'number', default: 24, schema: range(6, 120) },
  { name: 'depth', type: 'number', default: 18, schema: range(6, 120) },
  { name: 'seed', type: 'integer', default: 1, schema: range(0, 9999) },
  { name: 'growth', type: 'integer', default: 3, schema: range(1, 4) },
  { name: 'windowWidth', type: 'number', default: 1.4, schema: range(0.4, 4) },
  { name: 'windowHeight', type: 'number', default: 1.6, schema: range(0.4, 3) },
  { name: 'bay', type: 'number', default: 3, schema: range(1.5, 12) },
  { name: 'roof', type: 'string', default: 'flat', options: ROOFS },
] as const);
export type Building = PropsOf<typeof buildingProps>;
export type Plan = (typeof PLANS)[number];
export type Point = [number, number];

export const SILL = 0.9;
export const SLAB = 0.3;

const key = (i: number, j: number) => `${i},${j}`;
const cells = (rows: string[]) =>
  new Set(
    rows.flatMap((row, j) =>
      [...row].flatMap((c, i) => (c === '#' ? [key(i, j)] : []))
    )
  );
const SHAPES: Record<Exclude<Plan, 'lsystem'>, string[]> = {
  rectangle: ['#'],
  l: ['##', '#.'],
  u: ['###', '#.#'],
  t: ['.#.', '###'],
};

// A small seeded generator, so a seed always grows the same plan.
function random(seed: number) {
  let a = (seed + 1) * 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// An L-system: each F is rewritten `growth` times, then a turtle walks the
// word on a grid and every step it takes becomes a room-sized cell.
const RULES = ['F[+F]F', 'F[-F]F', 'FF[+F][-F]', 'F[+F]F[-F]', 'F+F[-F]'];
export function grow(seed: number, growth: number): Set<string> {
  const next = random(seed);
  let word = 'F';
  for (let n = 0; n < growth; n++)
    word = [...word]
      .map((c) => (c === 'F' ? RULES[Math.floor(next() * RULES.length)] : c))
      .join('');
  const filled = new Set([key(0, 0)]);
  const stack: number[][] = [];
  let [i, j, di, dj] = [0, 0, 1, 0];
  for (const c of word) {
    if (c === 'F') filled.add(key((i += di), (j += dj)));
    else if (c === '+') [di, dj] = [-dj, di];
    else if (c === '-') [di, dj] = [dj, -di];
    else if (c === '[') stack.push([i, j, di, dj]);
    else if (c === ']') [i, j, di, dj] = stack.pop()!;
  }
  return filled;
}

// Makes a set of cells one solid shape with one outline: courtyards are
// filled, and two cells that only touch at a corner get the cell between.
function solid(given: Set<string>): { filled: Set<string>; size: Point } {
  const at = [...given].map((k) => k.split(',').map(Number));
  const [li, lj] = [0, 1].map((n) => Math.min(...at.map((c) => c[n])));
  const [w, h] = [0, 1].map(
    (n) => Math.max(...at.map((c) => c[n])) - [li, lj][n] + 1
  );
  const filled = new Set(at.map(([i, j]) => key(i - li, j - lj)));
  for (let changed = true; changed;) {
    changed = false;
    for (let i = 0; i < w - 1; i++)
      for (let j = 0; j < h - 1; j++) {
        const [a, b, c, d] = [
          key(i, j),
          key(i + 1, j),
          key(i, j + 1),
          key(i + 1, j + 1),
        ].map((k) => filled.has(k));
        if (a === d && b === c && a !== b) {
          filled.add(a ? key(i + 1, j) : key(i, j));
          changed = true;
        }
      }
    const outside = new Set<string>();
    const queue: Point[] = [];
    for (let i = -1; i <= w; i++) queue.push([i, -1], [i, h]);
    for (let j = 0; j < h; j++) queue.push([-1, j], [w, j]);
    while (queue.length) {
      const [i, j] = queue.pop()!;
      const k = key(i, j);
      if (i < -1 || j < -1 || i > w || j > h) continue;
      if (outside.has(k) || filled.has(k)) continue;
      outside.add(k);
      queue.push([i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]);
    }
    for (let i = 0; i < w; i++)
      for (let j = 0; j < h; j++)
        if (!filled.has(key(i, j)) && !outside.has(key(i, j))) {
          filled.add(key(i, j));
          changed = true;
        }
  }
  return { filled, size: [w, h] };
}

// The outline of a solid set of cells, counter-clockwise in X/Z, with the
// points along a straight wall dropped.
function outline(filled: Set<string>): Point[] {
  const edges = new Map<string, Point>();
  for (const k of filled) {
    const [i, j] = k.split(',').map(Number);
    if (!filled.has(key(i, j - 1))) edges.set(key(i, j), [i + 1, j]);
    if (!filled.has(key(i + 1, j))) edges.set(key(i + 1, j), [i + 1, j + 1]);
    if (!filled.has(key(i, j + 1))) edges.set(key(i + 1, j + 1), [i, j + 1]);
    if (!filled.has(key(i - 1, j))) edges.set(key(i, j + 1), [i, j]);
  }
  const start = [...edges.keys()][0];
  const points: Point[] = [];
  for (let k = start, n = 0; n < edges.size; n++) {
    points.push(k.split(',').map(Number) as Point);
    k = key(...edges.get(k)!);
  }
  return points.filter((p, n) => {
    const a = points[(n + points.length - 1) % points.length];
    const b = points[(n + 1) % points.length];
    return (p[0] - a[0]) * (b[1] - p[1]) !== (p[1] - a[1]) * (b[0] - p[0]);
  });
}

const round = (n: number) => Math.round(n * 1000) / 1000;

// The plan of one floor: a closed polygon of [x, z] points centred on the
// origin, counter-clockwise, `width` by `depth` overall.
export function footprint(b: Building): Point[] {
  const { filled, size } = solid(
    b.plan === 'lsystem' ? grow(b.seed, b.growth) : cells(SHAPES[b.plan])
  );
  return outline(filled).map(([i, j]) => [
    round((i / size[0] - 0.5) * b.width),
    round((j / size[1] - 0.5) * b.depth),
  ]);
}

export const area = (points: Point[]) =>
  Math.abs(
    points.reduce((sum, [x, z], n) => {
      const [nx, nz] = points[(n + 1) % points.length];
      return sum + x * nz - nx * z;
    }, 0) / 2
  );

export type Wall = { from: Point; to: Point; length: number; out: Point };
export function walls(points: Point[]): Wall[] {
  return points.map((from, n) => {
    const to = points[(n + 1) % points.length];
    const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
    return {
      from,
      to,
      length,
      out: [(to[1] - from[1]) / length, -(to[0] - from[0]) / length],
    };
  });
}

// The outline moved outward by `t` (inward when negative). Every corner is a
// right angle, so each point moves by the two walls that meet at it.
export function offset(points: Point[], t: number): Point[] {
  const sides = walls(points);
  return points.map(([x, z], n) => {
    const a = sides[(n + sides.length - 1) % sides.length].out;
    const b = sides[n].out;
    return [round(x + (a[0] + b[0]) * t), round(z + (a[1] + b[1]) * t)];
  });
}

// Where the windows of one floor go: evenly along each wall, one per bay.
export type Opening = { wall: number; at: Point; along: Point; out: Point };
export function openings(b: Building, sides = walls(footprint(b))): Opening[] {
  return sides.flatMap((side, wall) => {
    const count = Math.floor(
      side.length / Math.max(b.bay, b.windowWidth + 0.4)
    );
    const along: Point = [
      (side.to[0] - side.from[0]) / side.length,
      (side.to[1] - side.from[1]) / side.length,
    ];
    return Array.from({ length: count }, (_, n): Opening => {
      const d = ((n + 0.5) * side.length) / count;
      return {
        wall,
        at: [side.from[0] + along[0] * d, side.from[1] + along[1] * d],
        along,
        out: side.out,
      };
    });
  });
}

// A window is never taller than the wall it is in leaves room for.
export const windowHeight = (b: Building) =>
  Math.min(b.windowHeight, b.floorHeight - SILL - SLAB - 0.2);
// A pitched roof sits on a rectangle; every other plan is roofed flat.
export const roofOf = (b: Building) =>
  b.plan === 'rectangle' ? b.roof : 'flat';
export const roofHeight = (b: Building) =>
  roofOf(b) === 'flat' ? 0 : Math.min(b.width, b.depth) * 0.3;
export const OVERHANG = 0.4;
// The sloped faces of a pitched roof, out to the eaves. A gable's ridge runs
// along the depth; a hip's runs along the longer side.
export function roofArea(b: Building): number {
  const kind = roofOf(b);
  if (kind === 'flat') return area(footprint(b));
  const rise = roofHeight(b);
  if (kind === 'gable')
    return (
      2 * (b.depth + OVERHANG * 2) * Math.hypot(b.width / 2 + OVERHANG, rise)
    );
  const short = Math.min(b.width, b.depth) / 2 + OVERHANG;
  const long = Math.max(b.width, b.depth) / 2 + OVERHANG;
  const ridge = Math.abs(b.width - b.depth) / 2;
  return 2 * (long + ridge + short) * Math.hypot(short, rise);
}

// What the building is made of, as a quantity take-off. Each line names the
// IFC class its elements would be exported as; the quantities are derived,
// never stored.
export type Line = {
  element: string;
  ifc: string;
  count: number;
  quantity: number;
  unit: 'm' | 'm²';
};
export type Summary = {
  height: number;
  floorArea: number;
  grossArea: number;
  perimeter: number;
  facadeArea: number;
  glazing: number;
  lines: Line[];
};
export function summary(b: Building): Summary {
  const points = footprint(b);
  const sides = walls(points);
  const floorArea = area(points);
  const perimeter = sides.reduce((sum, side) => sum + side.length, 0);
  const windows = openings(b, sides).length * b.floors;
  const windowArea = windows * b.windowWidth * windowHeight(b);
  const facadeArea = perimeter * b.floorHeight * b.floors;
  return {
    height: b.floors * b.floorHeight + roofHeight(b),
    floorArea,
    grossArea: floorArea * b.floors,
    perimeter,
    facadeArea,
    glazing: facadeArea ? windowArea / facadeArea : 0,
    lines: [
      {
        element: 'Storeys',
        ifc: 'IfcBuildingStorey',
        count: b.floors,
        quantity: b.floors * b.floorHeight,
        unit: 'm',
      },
      {
        element: 'Floor slabs',
        ifc: 'IfcSlab',
        count: b.floors,
        quantity: floorArea * b.floors,
        unit: 'm²',
      },
      {
        element: 'Walls',
        ifc: 'IfcWall',
        count: sides.length * b.floors,
        quantity: facadeArea - windowArea,
        unit: 'm²',
      },
      {
        element: 'Windows',
        ifc: 'IfcWindow',
        count: windows,
        quantity: windowArea,
        unit: 'm²',
      },
      {
        element: `Roof (${roofOf(b)})`,
        ifc: 'IfcRoof',
        count: 1,
        quantity: roofArea(b),
        unit: 'm²',
      },
    ],
  };
}
