import {
  defineProps,
  folder,
  hashOf,
  nodeAt,
  propsOf,
  setAt,
  withProp,
  WorkspaceError,
  type CommandSpec,
  type WorkspaceState,
  type Layout,
  type WorkspaceStore,
  type WorkspaceExtension,
} from '@constructive-desktop/plugin-workspace/kit';
import {
  initialMap,
  checkedMap,
  paint,
  type DepthMap,
  type Point,
} from './field.ts';

export const KINDS = {
  picker: 'depth.picker',
  paint: 'depth.paint',
  scene: 'depth.scene',
};
const props = defineProps([{ name: 'map', type: 'object' }] as const);
const previewProps = defineProps([
  { name: 'map', type: 'object' },
  { name: 'base', type: 'string' },
] as const);
export const depthDefinitions: NonNullable<
  WorkspaceExtension['definitions']
> = () => [
  {
    context: 'js',
    category: 'depth',
    name: 'map',
    inputs: [],
    outputs: [],
    props: [...props],
  },
  {
    context: 'js',
    category: 'depth',
    name: 'preview',
    inputs: [],
    outputs: [],
    props: [...previewProps],
  },
];
function fingerprint(state: WorkspaceState) {
  const node = nodeAt(state.graph, '/depth/map');
  return node ? hashOf(node) : '';
}
const defaultMap = initialMap();
export function mapOf(state: WorkspaceState): DepthMap {
  const node = nodeAt(state.graph, '/depth/map');
  return node ? checkedMap(propsOf(node, props).map) : defaultMap;
}
// In-flight UI state stays in the same graph, under Workspace's non-history
// context. The committed /depth/map is untouched until pointer release.
export function previewOf(state: WorkspaceState): DepthMap {
  const node = nodeAt(state.graph, '/workspace/depth-preview');
  const preview = node && propsOf(node, previewProps);
  return preview?.base === fingerprint(state)
    ? checkedMap(preview.map)
    : mapOf(state);
}
export function finishStroke(
  store: WorkspaceStore,
  base: DepthMap,
  points: Point[] | null
) {
  const unchanged = mapOf(store.getSnapshot()) === base;
  // Remove view-only preview BEFORE the undoable command captures its baseline.
  store.dispatch({ name: 'depth.preview' });
  return unchanged && points
    ? store.dispatch({ name: 'depth.stroke', args: { points } })
    : null;
}
function save(state: WorkspaceState, map: DepthMap) {
  const next = nodeAt(state.graph, '/depth')
    ? state
    : setAt(state, '/depth', folder('depth', { nodes: [], edges: [] }));
  return setAt(
    nodeAt(next.graph, '/workspace/depth-preview')
      ? setAt(next, '/workspace/depth-preview', null)
      : next,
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
function strokePoints(value: unknown): Point[] {
  return (typeof value === 'string' ? JSON.parse(value) : value) as Point[];
}
export const depthCommands: CommandSpec[] = [
  {
    name: 'depth.preview',
    summary: 'Preview a stroke in both panes; omit points to discard it.',
    mutates: true,
    args: { properties: { points: { type: 'json' } } },
    run: (state, args) =>
      safely(() =>
        setAt(
          state,
          '/workspace/depth-preview',
          args.points
            ? withProp(
                withProp(
                  { name: 'depth-preview', type: 'depth:preview' },
                  previewProps[0],
                  paint(mapOf(state), strokePoints(args.points))
                ),
                previewProps[1],
                fingerprint(state)
              )
            : null
        )
      ),
  },
  {
    name: 'depth.stroke',
    summary: 'Paint normalized [u,v] points onto the depth map.',
    mutates: true,
    args: { required: ['points'], properties: { points: { type: 'json' } } },
    run: (state, args) =>
      safely(() => save(state, paint(mapOf(state), strokePoints(args.points)))),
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
        value: { type: 'number' },
        brush: {
          type: 'string',
          enum: ['level', 'raise', 'lower', 'flatten', 'smooth'],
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
      'insert right depth.picker --name picker',
      'insert right depth.paint --name paint',
      'insert right depth.scene --name terrain',
      'resize /split1 2,3,6',
      'focus /paint',
    ],
  },
};
