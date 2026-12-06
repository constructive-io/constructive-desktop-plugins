import {
  type CommandSpec,
  folder,
  type Json,
  type Layout,
  nodeAt,
  propsOf,
  type Selected,
  setAt,
  type WorkspaceExtension,
  type WorkspaceState,
  withProp,
} from '@constructive-desktop/plugin-workspace/kit';
import { type Building, buildingProps, summary } from './model.ts';

export const KINDS = {
  form: 'building.form',
  plan: 'building.plan',
  model: 'building.model',
  schedule: 'building.schedule',
};
// The building is one typed FBP node. It stores only what differs from the
// defaults, so an untouched building is an empty node.
const PATH = '/building/spec';
const blank = { name: 'spec', type: 'building:spec' };
export const buildingDefinitions: NonNullable<
  WorkspaceExtension['definitions']
> = () => [
  {
    context: 'js',
    category: 'building',
    name: 'spec',
    inputs: [],
    outputs: [],
    props: buildingProps.map((def) =>
      'options' in def ? { ...def, options: [...def.options] } : def
    ),
  },
];
export const buildingOf = (state: WorkspaceState): Building =>
  propsOf(nodeAt(state.graph, PATH) ?? blank, buildingProps);

function change(state: WorkspaceState, args: Record<string, Json>) {
  const held = nodeAt(state.graph, '/building')
    ? state
    : setAt(state, '/building', folder('building', { nodes: [], edges: [] }));
  return setAt(
    held,
    PATH,
    buildingProps.reduce(
      (node, def) =>
        args[def.name] === undefined
          ? node
          : withProp(node, def, args[def.name]),
      nodeAt(held.graph, PATH) ?? blank
    )
  );
}

const fixed = (n: number) => n.toFixed(1);
export function report(b: Building): string {
  const s = summary(b);
  return [
    `${b.floors} floors · ${fixed(s.height)} m tall · ${fixed(s.grossArea)} m² gross · ${Math.round(s.glazing * 100)}% glazed`,
    ...s.lines.map(
      (line) =>
        `${line.element.padEnd(14)} ${line.ifc.padEnd(18)} ${String(line.count).padStart(5)}  ${fixed(line.quantity)} ${line.unit}`
    ),
  ].join('\n');
}

export const buildingCommands: CommandSpec[] = [
  {
    name: 'building.set',
    summary: 'Change the building: floors, plan, size, windows or roof.',
    mutates: true,
    args: {
      properties: Object.fromEntries(
        buildingProps.map((def) => [
          def.name,
          'options' in def
            ? { type: 'string', enum: [...def.options] }
            : { type: 'number' },
        ])
      ),
    },
    run: (state, args) => change(state, args),
  },
  {
    name: 'building.reset',
    summary: 'Start again from the default building; undo restores it.',
    mutates: true,
    args: { properties: {} },
    run: (state) =>
      nodeAt(state.graph, PATH) ? setAt(state, PATH, blank) : state,
  },
  {
    name: 'building.report',
    summary: 'List what the building is made of, with areas and counts.',
    mutates: false,
    args: { properties: {} },
    run: (state) => ({ state, output: report(buildingOf(state)) }),
  },
];

// Lets the Inspector and Parameters panes show and edit the building too.
type Tree = NonNullable<WorkspaceState['graph']['nodes']>[number];
const shown = (node: Tree): boolean =>
  node.type.startsWith('pane:building.') || (node.nodes ?? []).some(shown);
// Only in a workspace that shows the building, so one without it still shows
// other extensions' selections. Focus does not matter: editing in the
// Parameters pane moves it there.
export const buildingSelection = (state: WorkspaceState): Selected | null => {
  if (!(state.graph.nodes ?? []).some(shown)) return null;
  const node = nodeAt(state.graph, PATH) ?? blank;
  const b: Record<string, Json> = buildingOf(state);
  return {
    title: 'Building',
    type: node.type,
    params: buildingProps.map((def) => ({
      name: def.name,
      value: b[def.name],
      ...('options' in def && { options: def.options }),
    })),
    definitions: buildingProps,
    inputs: [],
    output: null,
    source: node as unknown as Json,
    set: (name, value) => ({ name: 'building.set', args: { [name]: value } }),
  };
};

export const buildingLayouts: Record<string, Layout> = {
  'building-studio': {
    summary: 'Shape a building beside its floor plan, 3D model and schedule.',
    script: [
      'building.set',
      'insert right building.form --name design',
      'insert right building.plan --name plan',
      'insert right building.model --name model',
      'resize /split1 3,4,6',
      'split column building.schedule --target /plan --name schedule',
      'focus /design',
    ],
  },
};
