import * as core from '@constructive-3d/core';
import { plainValue, storedValue, SUBNET } from '@fbp/spec';
import type { Graph, Node, NodeDefinition } from '@fbp/types';
import type { Constructive3DMode } from '@constructive-3d/threejs';
import {
  allPanes,
  insertPane,
  nodeAt,
  restored,
  setAt,
  setDefinitions,
  hashOf,
  shown,
  viewOf,
  WorkspaceError,
  type CommandSpec,
  type Json,
  type PaneEntry,
  type WorkspaceState,
} from '@constructive-desktop/plugin-workspace/kit';
import { checkScene, compileText, SAMPLE } from './scene.ts';

export const KIND = 'c3d.editor';
export type EditorView = {
  selection?: string;
  viewer?: Json;
  mode?: Exclude<Constructive3DMode, 'command'>;
};

// Literal-escape values at the Workspace boundary; Constructive3D receives its public
// StorageGraph unchanged on the way out. No parallel source/command log.
function values<T>(given: T, encode: boolean): T {
  const tree = given as {
    props?: { value?: unknown }[];
    nodes?: unknown[];
    definitions?: { graph?: unknown }[];
  };
  return {
    ...tree,
    ...(tree.props
      ? {
          props: tree.props.map((p) => ({
            ...p,
            value: encode ? storedValue(p.value) : plainValue(p.value),
          })),
        }
      : {}),
    ...(tree.nodes ? { nodes: tree.nodes.map((n) => values(n, encode)) } : {}),
    ...(tree.definitions
      ? {
          definitions: tree.definitions.map((d) => ({
            ...d,
            ...(d.graph ? { graph: values(d.graph, encode) } : {}),
          })),
        }
      : {}),
  } as T;
}

export function paneOf(state: WorkspaceState, target?: string): PaneEntry {
  const pane = allPanes(state.graph).find(
    (p) => p.address === (target ?? state.view.focus) && p.kind === KIND
  );
  if (!pane)
    throw new WorkspaceError(
      'no_target',
      'Select a Constructive3D pane first.'
    );
  return pane;
}

export const editorView = (
  state: WorkspaceState,
  pane: PaneEntry
): EditorView =>
  (viewOf<Record<string, Json>>(state, 'c3d')?.[pane.id] as EditorView) ?? {};

export function sceneOf(
  state: WorkspaceState,
  pane: PaneEntry
): core.StorageGraph | null {
  const node = nodeAt(state.graph, `${pane.address}/scene`);
  if (!node) return null;
  const types = new Set<string>();
  const collect = (nodes: Node[]) =>
    nodes.forEach((n) => {
      types.add(n.type);
      collect(n.nodes ?? []);
    });
  collect(node.nodes ?? []);
  return values(
    {
      context: 'constructive-3d',
      nodes: node.nodes ?? [],
      edges: node.edges ?? [],
      definitions: (state.graph.definitions ?? []).filter(
        (d) =>
          d.context === 'constructive-3d' &&
          types.has(`${d.category}:${d.name}`)
      ),
    },
    false
  ) as unknown as core.StorageGraph;
}

function putScene(
  state: WorkspaceState,
  pane: PaneEntry,
  graph: core.StorageGraph
): WorkspaceState {
  graph = checkScene(graph);
  const node = nodeAt(state.graph, pane.address);
  // FBP has exactly one definitions table, at the workspace root. Give
  // Constructive3D's per-scene generated types stable content identities so two scenes
  // with different port declarations never overwrite one another's types.
  const types = new Map<string, string>();
  const definitions = graph.definitions.map((d) => {
    const name = `workspace-${hashOf({ nodes: [], edges: [], definitions: [d as NodeDefinition] }).slice(0, 24)}`;
    types.set(`${d.category}:${d.name}`, `${d.category}:${name}`);
    return { ...d, name } as NodeDefinition;
  });
  const rename = (nodes: core.StorageGraph['nodes']): Node[] =>
    nodes.map((n) => ({
      ...n,
      type: types.get(n.type) ?? n.type,
      ...(n.nodes ? { nodes: rename(n.nodes) } : {}),
    })) as Node[];
  const scene: Node = {
    name: 'scene',
    type: SUBNET,
    context: 'constructive-3d',
    nodes: rename(values(graph, true).nodes),
    edges: [...graph.edges],
  };
  const next = setAt(state, pane.address, {
    ...node,
    nodes: [scene],
    edges: [],
  });
  const used = new Set<string>();
  const collect = (nodes: Node[]) =>
    nodes.forEach((n) => {
      used.add(n.type);
      collect(n.nodes ?? []);
    });
  collect(next.graph.nodes);
  const table = new Map<string, NodeDefinition>();
  for (const d of [...(state.graph.definitions ?? []), ...definitions]) {
    if (
      d.context === 'constructive-3d' &&
      d.name.startsWith('workspace-') &&
      !used.has(`${d.category}:${d.name}`)
    )
      continue;
    table.set(`${d.context}:${d.category}:${d.name}`, d);
  }
  return setDefinitions(next, [...table.values()]);
}

function putView(state: WorkspaceState, pane: PaneEntry, changes: EditorView) {
  return setAt(
    state,
    '/workspace/c3d',
    shown('c3d', {
      ...viewOf<Record<string, Json>>(state, 'c3d'),
      [pane.id]: { ...editorView(state, pane), ...changes } as Json,
    })
  );
}

// A replaced scene starts from its own camera with nothing selected.
function replaceScene(
  state: WorkspaceState,
  pane: PaneEntry,
  graph: core.StorageGraph
) {
  const next = putScene(state, pane, graph);
  const { selection, viewer } = editorView(next, pane);
  return selection || viewer
    ? putView(next, pane, { viewer: null, selection: '' })
    : next;
}

export const initializeScene = (state: WorkspaceState, pane: PaneEntry) =>
  putScene(state, pane, compileText(SAMPLE));

const target = {
  type: 'string' as const,
  description: 'Constructive3D pane path. Default: the active pane.',
};
export const c3dCommands: CommandSpec[] = [
  {
    name: 'c3d.open',
    aliases: ['c3d'],
    summary: 'Open a Constructive3D editor pane.',
    mutates: true,
    args: { properties: {} },
    run: (state) => {
      const next = insertPane(state, null, 'right', {
        kind: KIND,
        name: 'c3d',
      });
      return putScene(next, paneOf(next), compileText(SAMPLE));
    },
  },
  {
    name: 'c3d.source',
    summary:
      'Compile scene text and replace the active scene in one undo step.',
    mutates: true,
    args: {
      properties: { text: { type: 'string' }, target },
      required: ['text'],
    },
    run: (state, args) =>
      replaceScene(state, paneOf(state, args.target), compileText(args.text)),
  },
  {
    name: 'c3d.import',
    summary:
      'Replace the scene from a standalone Constructive3D storage graph.',
    mutates: true,
    args: {
      properties: { graph: { type: 'object' }, target },
      required: ['graph'],
    },
    run: (state, args) =>
      replaceScene(state, paneOf(state, args.target), args.graph),
  },
  {
    name: 'c3d.select',
    summary: 'Select an object by its Constructive3D node path.',
    mutates: true,
    args: { properties: { path: { type: 'string' }, target } },
    run: (state, args) =>
      putView(state, paneOf(state, args.target), {
        selection: args.path ?? '',
      }),
  },
  {
    name: 'c3d.view',
    summary: 'Save camera and display state in the workspace context.',
    mutates: true,
    args: {
      properties: { viewer: { type: 'json' }, target },
      required: ['viewer'],
    },
    run: (state, args) =>
      putView(state, paneOf(state, args.target), { viewer: args.viewer }),
  },
  {
    name: 'c3d.mode',
    summary: 'Set this pane’s input mode.',
    mutates: true,
    positional: ['mode'],
    args: {
      properties: {
        mode: {
          type: 'string',
          enum: ['normal', 'fly', 'select', 'move', 'rotate', 'insert'],
        },
        target,
      },
      required: ['mode'],
    },
    run: (state, args) =>
      putView(state, paneOf(state, args.target), { mode: args.mode }),
  },
  {
    name: 'c3d.edit',
    summary:
      'Run a Constructive3D modeling command on the resulting scene graph.',
    mutates: true,
    positional: ['line'],
    args: {
      properties: {
        line: { type: 'string' },
        path: { type: 'string' },
        target,
      },
      required: ['line'],
    },
    run: (state, args) => {
      const pane = paneOf(state, args.target);
      const result = core.applySceneCommand(
        sceneOf(state, pane) ?? compileText(SAMPLE),
        args.line,
        args.path ?? editorView(state, pane).selection
      );
      if ('diagnostics' in result)
        throw new WorkspaceError(
          'invalid_scene',
          result.diagnostics.map((d) => d.message).join('\n')
        );
      return putView(putScene(state, pane, result.value.graph), pane, {
        selection: result.value.selection ?? '',
      });
    },
  },
  {
    name: 'c3d.reseed',
    summary: 'Increment the selected procedural node’s seed.',
    mutates: true,
    args: { properties: { path: { type: 'string' }, target } },
    run: (state, args, ctx) => {
      const pane = paneOf(state, args.target);
      const scene = sceneOf(state, pane);
      const path = args.path ?? editorView(state, pane).selection;
      const compiled = core.fromStorageGraph(scene);
      if ('diagnostics' in compiled)
        throw new WorkspaceError(
          'invalid_scene',
          compiled.diagnostics.map((d) => d.message).join('\n')
        );
      const node = compiled.value.graph.nodes.find(
        (n) => n.name === encodeURIComponent(path ?? '')
      );
      const seed = node?.props?.find((p) => p.name === 'seed')?.value;
      if (typeof seed !== 'number' || !Number.isFinite(seed))
        throw new WorkspaceError(
          'invalid_scene',
          'Select a procedural node with a numeric seed first.'
        );
      return ctx.run(
        state,
        `c3d.edit ${JSON.stringify(`set seed ${seed + 1}`)} --target ${JSON.stringify(pane.address)} --path ${JSON.stringify(path)}`
      );
    },
  },
  {
    name: 'c3d.graph',
    summary:
      'Open the selected object in the Flows pane without copying the scene.',
    mutates: true,
    args: { properties: { target } },
    run: (state, args, ctx) => {
      const pane = paneOf(state, args.target);
      return ctx.run(
        state,
        `graph.open --source ${JSON.stringify(`${pane.address}/scene`)} --node ${JSON.stringify(editorView(state, pane).selection ?? '')}`
      );
    },
  },
  {
    name: 'c3d.restore',
    summary:
      'Restore a whole .fbp workspace, including its scenes and active pane.',
    mutates: true,
    history: 'always',
    args: { properties: { graph: { type: 'object' } }, required: ['graph'] },
    run: (_state, args) => {
      const graph = args.graph as Graph;
      if (
        !Array.isArray(graph.nodes) ||
        !Array.isArray(graph.edges) ||
        graph.context !== 'js'
      )
        throw new WorkspaceError(
          'invalid_workspace',
          'Choose a Workspace .fbp file.'
        );
      const state = restored(graph);
      for (const pane of allPanes(graph).filter((p) => p.kind === KIND)) {
        const scene = sceneOf(state, pane);
        if (scene) checkScene(scene);
      }
      return state;
    },
  },
];
