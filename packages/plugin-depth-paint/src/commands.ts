import {
  defineProps,
  folder,
  nodeAt,
  propsOf,
  setAt,
  withProp,
  WorkspaceError,
  type CommandSpec,
  type WorkspaceState,
  type Layout,
} from '@constructive-desktop/plugin-workspace/kit';
import {
  initialMap,
  checkedMap,
  paint,
  type DepthMap,
  type Point,
} from './field.ts';

export const KINDS = { paint: 'depth.paint', scene: 'depth.scene' };
const props = defineProps([{ name: 'map', type: 'object' }] as const);
export const depthDefinitions = () => [
  {
    context: 'js',
    category: 'depth',
    name: 'map',
    inputs: [],
    outputs: [],
    props: [...props],
  },
];
export function mapOf(state: WorkspaceState): DepthMap {
  const node = nodeAt(state.graph, '/depth/map');
  return node ? checkedMap(propsOf(node, props).map) : initialMap();
}
function save(state: WorkspaceState, map: DepthMap) {
  const next = nodeAt(state.graph, '/depth')
    ? state
    : setAt(state, '/depth', folder('depth', { nodes: [], edges: [] }));
  return setAt(
    next,
    '/depth/map',
    withProp({ name: 'map', type: 'depth:map' }, props[0], checkedMap(map))
  );
}
function safely(run: () => WorkspaceState): WorkspaceState {
  try {
    return run();
  } catch (error) {
    throw new WorkspaceError('invalid_args', (error as Error).message);
  }
}
export const depthCommands: CommandSpec[] = [
  {
    name: 'depth.stroke',
    summary: 'Paint normalized [u,v] points onto the depth map.',
    mutates: true,
    args: { required: ['points'], properties: { points: { type: 'array' } } },
    run: (state, args) =>
      safely(() => save(state, paint(mapOf(state), args.points as Point[]))),
  },
  {
    name: 'depth.configure',
    summary: 'Set a brush or the numeric elevation range.',
    mutates: true,
    args: {
      properties: {
        low: { type: 'number' },
        high: { type: 'number' },
        radius: { type: 'number' },
        strength: { type: 'number' },
        brush: {
          type: 'string',
          enum: ['raise', 'lower', 'flatten', 'smooth'],
        },
      },
    },
    run: (state, args) =>
      safely(() => save(state, { ...mapOf(state), ...args })),
  },
  {
    name: 'depth.clear',
    summary: 'Flatten the depth map; undo restores it.',
    mutates: true,
    args: { properties: {} },
    run: (state) =>
      save(state, {
        ...mapOf(state),
        samples: mapOf(state).samples.map(() => 0),
        path: [],
      }),
  },
];
export const depthLayouts: Record<string, Layout> = {
  'depth-paint': {
    summary:
      'Paint a depth map beside its Vim3D heightfield and projected stroke.',
    script: [
      'depth.configure',
      'insert right depth.paint --name paint',
      'insert right depth.scene --name terrain',
      'focus /paint',
    ],
  },
};
