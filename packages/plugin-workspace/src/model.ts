import { GRAPH_OUTPUT, plainValue, storedValue, SUBNET } from '@fbp/spec';
import type { Edge, Graph, Node, NodeDefinition } from '@fbp/types';

// The workspace is an FBP graph. Panes, splits and groups are nodes; a child is
// wired to its container through an edge, and the order of a container's
// incoming edges is the order of its children on screen.

export type Json =
  null | boolean | number | string | Json[] | { [key: string]: Json };
export type ResourceRef = { kind: string; id: string };
export type PaneContext = {
  resource?: ResourceRef | null;
  renderer?: string;
  cwd?: string;
  terminalMode?: 'command' | 'shell';
  title?: string;
  // The bottom terminal that toggle-terminal opens and closes.
  panel?: boolean;
  // Whether a file that is opened may go here. Default: editors and previews.
  targetable?: boolean;
  // A tab that the next preview takes the place of.
  preview?: boolean;
  // Whose folder, resource and selection the pane shows: its own when unset,
  // '@active' for the process in use, '@follow:<pane id>' for one pane's.
  process?: string;
  // The id of the pane this one opens files in, instead of the target.
  linkTo?: string;
};
export type Direction = 'row' | 'column';
export type Side = 'left' | 'right' | 'up' | 'down';
export type View = {
  scope: string;
  focus: string | null;
  // The pane a file opens in: the last pane in use that is targetable.
  target?: string | null;
  // The id of the pane whose process is the active one.
  active?: string | null;
  // Pane ids, the one used last first. A tab group shows its first of these.
  recent?: string[];
  // What each extension shows of its data: a selection, the last results.
  docs?: Record<string, Record<string, Json>>;
};
// The graph is the whole workspace. `view` is what its context node holds,
// read out so a command can ask where it is.
export type WorkspaceState = { graph: Graph; view: View };

export type LayoutNode =
  | {
      type: 'pane';
      address: string;
      id: string;
      name: string;
      kind: string;
      context: PaneContext;
    }
  | { type: 'group'; address: string; name: string; panes: number }
  | {
      type: 'split';
      address: string;
      name: string;
      direction: Direction;
      sizes: number[];
      children: LayoutNode[];
    }
  | {
      type: 'tabs';
      address: string;
      name: string;
      // The name of the child that is shown.
      active: string;
      children: LayoutNode[];
    };

export const ROOT = 'root';
// The context of the graph and of every definition: FBP's for JavaScript.
export const GRAPH_CONTEXT = 'js';
// What Workspace's own nodes are, named the FBP way, category:name.
export const SPLIT = 'workspace:split';
// Panes that share one place, one shown at a time. Which one is a prop.
export const TABS = 'workspace:tabs';
// A group is an FBP subnet: a node that holds its own nodes and edges.
export const GROUP = SUBNET;
// An extension's data: a folder of nodes that is not on screen.
export const FOLDER = 'workspace:folder';
// Where the workspace keeps what it shows: the pane in use, the group it is
// in and what each extension shows. /workspace is not on screen, and a change
// to it alone is not an undo step.
export const CONTEXT = 'workspace:context';
const HOME = 'workspace';
// A pane is of the category `pane`, named by its kind: pane:terminal.
const PANE = 'pane:';

export type Scope = { nodes: Node[]; edges: Edge[] };

export class WorkspaceError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

function fail(code: string, message: string): never {
  throw new WorkspaceError(code, message);
}

const rootNode = (): Node => ({ name: ROOT, type: GRAPH_OUTPUT });

const valued = (values: Record<string, Json>) =>
  Object.entries(values)
    .filter(([, value]) => value !== null && value !== undefined)
    .map(([name, value]) => ({
      name,
      type: 'json',
      value: storedValue(value),
    }));

const valuesOf = (node: Node): Record<string, Json> =>
  Object.fromEntries(
    (node.props ?? []).map((p) => [p.name, plainValue(p.value) as Json])
  );

function contextNode(view: View): Node {
  const shown = Object.entries(view.docs ?? {}).map(([name, doc]) => ({
    name,
    type: CONTEXT,
    props: valued(doc),
  }));
  return {
    name: HOME,
    type: CONTEXT,
    props: valued({
      scope: view.scope,
      focus: view.focus,
      target: view.target ?? null,
      active: view.active ?? null,
      recent: view.recent ?? [],
    }),
    ...(shown.length ? { nodes: shown } : {}),
  };
}

const isContext = (node: Node) => node.name === HOME && node.type === CONTEXT;

// Writes the view into the context node, so the graph holds all of it.
export function settled(given: WorkspaceState): WorkspaceState {
  const state = pointed(given);
  const next = contextNode(state.view);
  const at = state.graph.nodes.find(isContext);
  if (at && JSON.stringify(at) === JSON.stringify(next)) return state;
  return {
    ...state,
    graph: {
      ...state.graph,
      nodes: at
        ? state.graph.nodes.map((node) => (node === at ? next : node))
        : [...state.graph.nodes, next],
    },
  };
}

// The next state, with every part that did not change kept as the object it
// was. A selector compares by reference, so a command that changes nothing
// gives back `previous` itself and nothing renders again.
export function shared(
  previous: WorkspaceState,
  next: WorkspaceState
): WorkspaceState {
  if (next === previous) return previous;
  const view =
    next.view === previous.view ||
    JSON.stringify(next.view) === JSON.stringify(previous.view)
      ? previous.view
      : next.view;
  if (next.graph === previous.graph && view === previous.view) return previous;
  return view === next.view ? next : { graph: next.graph, view };
}

function viewFrom(graph: Graph): View {
  const context = graph.nodes.find(isContext);
  const { scope, focus, target, active, recent } = valuesOf(context);
  const docs = (context.nodes ?? []).map((node) => [node.name, valuesOf(node)]);
  return {
    scope: (scope as string) ?? '/',
    focus: (focus as string) ?? null,
    ...(target ? { target: target as string } : {}),
    ...(active ? { active: active as string } : {}),
    ...(Array.isArray(recent) && recent.length
      ? { recent: recent as string[] }
      : {}),
    ...(docs.length ? { docs: Object.fromEntries(docs) } : {}),
  };
}

// The workspace a graph describes. A graph with no context opens at the top.
export function restored(graph: Graph): WorkspaceState {
  return graph.nodes.some(isContext)
    ? { graph, view: viewFrom(graph) }
    : settled({ graph, view: { scope: '/', focus: firstFocus(graph, '/') } });
}

export function emptyState(): WorkspaceState {
  return settled({
    graph: {
      name: 'workspace',
      context: GRAPH_CONTEXT,
      nodes: [rootNode()],
      edges: [],
    },
    view: { scope: '/', focus: null },
  });
}

// The data an extension keeps in the workspace: a folder of nodes under its
// own id, so each one has a path (/graph/price) and its values are props. It
// is part of the graph, so it undoes, saves and loads with the panes.
export function folderOf(state: WorkspaceState, id: string): Scope {
  const folder = state.graph.nodes.find(
    (node) => node.name === id && node.type === FOLDER
  );
  return { nodes: folder?.nodes ?? [], edges: folder?.edges ?? [] };
}

// Puts a node at a path, in place of the one there or as a new one, and
// takes the one there away for null. It is the one way to write the tree:
// an extension's data (/graph/price) and what it shows (/workspace/graph)
// are set the same way. A change under /workspace is not an undo step.
export function setAt(
  given: WorkspaceState,
  path: string,
  node: Node | null
): WorkspaceState {
  const state = settled(given);
  const name = leaf(path);
  const scope = parentScope(path);
  if (!name) fail('invalid_args', 'A node cannot be put at /.');
  if (node && node.name !== name)
    fail('invalid_args', `The node at ${path} must be named ${name}.`);
  if (scope !== '/' && !nodeAt(state.graph, scope))
    fail('not_found', `No node at ${scope}.`);
  const taken = nodeAt(state.graph, path);
  if (taken && node && taken.type !== node.type)
    fail('name_taken', `${path} is in use by a ${taken.type}.`);
  const graph = updateScope(state.graph, scope, (current) => ({
    edges: current.edges,
    nodes: !node
      ? current.nodes.filter((n) => n !== taken)
      : taken
        ? current.nodes.map((n) => (n === taken ? node : n))
        : [...current.nodes, node],
  }));
  const shown = segments(path)[0] === HOME && graph.nodes.some(isContext);
  return { graph, view: shown ? viewFrom(graph) : state.view };
}

// The types the graph holds, as FBP keeps them: one table at its root, each
// by its context, category and name. They are part of the graph, so they
// undo, save, load and hash with it.
export const definitionsOf = (state: WorkspaceState): NodeDefinition[] =>
  state.graph.definitions ?? [];
export function setDefinitions(
  given: WorkspaceState,
  definitions: NodeDefinition[]
): WorkspaceState {
  const state = settled(given);
  const { definitions: _, ...graph } = state.graph;
  return {
    ...state,
    graph: definitions.length ? { ...graph, definitions } : graph,
  };
}

// A folder of nodes, to keep an extension's data at /<name>.
export const folder = (name: string, { nodes, edges }: Scope): Node => ({
  name,
  type: FOLDER,
  nodes,
  edges,
});

// A node of the workspace context, to keep what an extension shows at
// /workspace/<name>, one prop for each value.
export const shown = (name: string, values: Record<string, Json>): Node => ({
  name,
  type: CONTEXT,
  props: valued(values),
});

// The value a reference names: a prop of a node, as in /workspace.focus.
export function valueAt(graph: Graph, ref: string): Json | undefined {
  const dot = ref.lastIndexOf('.');
  if (dot <= ref.lastIndexOf('/')) return undefined;
  const path = ref.slice(0, dot);
  // Only a path as it is written everywhere else names a node: /a/b.
  if (path !== `/${segments(path).join('/')}`) return undefined;
  const node = nodeAt(graph, path);
  if (!node) return undefined;
  const prop = node.props?.find((p) => p.name === ref.slice(dot + 1));
  return (plainValue(prop?.value) ?? null) as Json;
}

// What an extension shows of its data, under its own id.
export function viewOf<T extends Record<string, Json>>(
  state: WorkspaceState,
  id: string
): T | undefined {
  return state.view.docs?.[id] as T | undefined;
}

export const paneType = (kind: string) => `${PANE}${kind}`;
export const isPane = (node: Node) => node.type.startsWith(PANE);

const element = [{ name: 'element', type: 'element' }];
const children = [{ name: 'children', type: 'element', multi: true }];

// What the nodes of a workspace are, as FBP definitions: the types Workspace
// has of its own and a pane type for each kind of pane. A graph is checked
// against these, so a node of a type nothing defines is found.
export const workspaceDefinitions = (kinds: string[]): NodeDefinition[] => [
  {
    context: GRAPH_CONTEXT,
    category: 'workspace',
    name: 'split',
    description: 'Panes side by side, or one above the other.',
    inputs: children,
    outputs: element,
    props: [
      { name: 'direction', type: 'string', options: ['row', 'column'] },
      { name: 'sizes', type: 'json' },
    ],
  },
  {
    context: GRAPH_CONTEXT,
    category: 'workspace',
    name: 'tabs',
    description: 'Panes in one place, one shown at a time.',
    inputs: children,
    outputs: element,
  },
  {
    context: GRAPH_CONTEXT,
    category: 'workspace',
    name: 'folder',
    description: 'Nodes an extension keeps, as a folder of the workspace.',
  },
  {
    context: GRAPH_CONTEXT,
    category: 'workspace',
    name: 'context',
    description: 'What is shown and in use: not an undo step.',
  },
  ...kinds.map((kind) => ({
    context: GRAPH_CONTEXT,
    category: PANE.slice(0, -1),
    name: kind,
    description: `A ${kind} pane.`,
    outputs: element,
    props: [
      { name: 'id', type: 'string' },
      { name: 'context', type: 'json' },
    ],
  })),
];
export const paneKind = (node: Node) => node.type.slice(PANE.length);

export function segments(path: string): string[] {
  return path.split('/').filter(Boolean);
}

export function join(scope: string, name: string): string {
  return scope === '/' ? `/${name}` : `${scope}/${name}`;
}

export function parentScope(address: string): string {
  const parts = segments(address);
  return parts.length <= 1 ? '/' : `/${parts.slice(0, -1).join('/')}`;
}

export function leaf(address: string): string {
  return segments(address).at(-1) ?? '';
}

function prop<T>(node: Node, name: string, fallback: T): T {
  const found = node.props?.find((p) => p.name === name);
  return found?.value === undefined ? fallback : (plainValue(found.value) as T);
}

function withProp(node: Node, name: string, value: Json): Node {
  const props = (node.props ?? []).filter((p) => p.name !== name);
  return {
    ...node,
    props: [...props, { name, type: 'json', value: storedValue(value) }],
  };
}

export function contextOf(node: Node): PaneContext {
  return prop<PaneContext>(node, 'context', {});
}

// Panes live in groups. Only a lookup may also read inside a folder.
function scopeAt(graph: Graph, scope: string, folders = false): Scope {
  let current: Scope = graph;
  for (const name of segments(scope)) {
    const node = current.nodes.find((n) => n.name === name);
    if (
      !node ||
      (node.type !== GROUP &&
        !(
          folders &&
          (node.type === FOLDER || node.type === CONTEXT || isPane(node))
        ))
    )
      fail('not_found', `No group at ${scope}.`);
    current = { nodes: node.nodes ?? [], edges: node.edges ?? [] };
  }
  return current;
}

function updateScope(
  graph: Graph,
  scope: string,
  change: (scope: Scope) => Scope
): Graph {
  function step(current: Scope, path: string[]): Scope {
    const [name, ...rest] = path;
    if (name === undefined) return change(current);
    return {
      edges: current.edges,
      nodes: current.nodes.map((node) => {
        if (node.name !== name) return node;
        const next = step(
          { nodes: node.nodes ?? [], edges: node.edges ?? [] },
          rest
        );
        return { ...node, nodes: next.nodes, edges: next.edges };
      }),
    };
  }
  const next = step(graph, segments(scope));
  return { ...graph, nodes: next.nodes, edges: next.edges };
}

export function nodeAt(graph: Graph, address: string): Node | undefined {
  try {
    return scopeAt(graph, parentScope(address), true).nodes.find(
      (n) => n.name === leaf(address)
    );
  } catch {
    return undefined;
  }
}

function requireNode(graph: Graph, address: string | null | undefined): Node {
  if (!address) fail('no_target', 'No pane is focused. Name a target.');
  const node = nodeAt(graph, address);
  if (!node || node.name === ROOT) fail('not_found', `Nothing at ${address}.`);
  // An extension's data changes by its own commands, not the pane ones.
  const top = nodeAt(graph, `/${segments(address)[0]}`).type;
  if (top === FOLDER || top === CONTEXT)
    fail('not_found', `${address} is not a pane, split or group.`);
  return node;
}

const childrenOf = (scope: Scope, container: string) =>
  scope.edges.filter((e) => e.dst.node === container).map((e) => e.src.node);

const parentOf = (scope: Scope, name: string) =>
  scope.edges.find((e) => e.src.node === name)?.dst.node;

const edge = (child: string, container: string): Edge => ({
  src: { node: child, port: 'element' },
  dst: { node: container, port: container === ROOT ? 'value' : 'children' },
});

function nextName(scope: Scope, base: string): string {
  if (!/^[\w.-]+$/.test(base))
    fail(
      'invalid_args',
      `"${base}" is not a name. Use letters, digits, dot, dash or underscore.`
    );
  const taken = new Set(scope.nodes.map((n) => n.name));
  if (!taken.has(base) && !/\d$/.test(base) && base !== ROOT) return base;
  const stem = base.replace(/\d+$/, '');
  for (let i = 1; ; i += 1) if (!taken.has(`${stem}${i}`)) return `${stem}${i}`;
}

function sizesOf(scope: Scope, split: Node): number[] {
  const count = childrenOf(scope, split.name).length;
  const sizes = prop<number[]>(split, 'sizes', []);
  return sizes.length === count
    ? sizes
    : Array.from({ length: count }, () => 1);
}

// Puts `incoming` where `anchor` sits in its container, before or after it.
function placeBeside(
  scope: Scope,
  anchor: string,
  incoming: string,
  before: boolean,
  share: number
): Scope {
  const container = parentOf(scope, anchor);
  const edges: Edge[] = [];
  for (const e of scope.edges) {
    const isAnchor = e.src.node === anchor && e.dst.node === container;
    if (isAnchor && before) edges.push(edge(incoming, container));
    edges.push(e);
    if (isAnchor && !before) edges.push(edge(incoming, container));
  }
  const nodes = scope.nodes.map((node) => {
    if (node.name !== container || node.type !== SPLIT) return node;
    const sizes = sizesOf(scope, node);
    const at = childrenOf(scope, container).indexOf(anchor);
    const kept = sizes[at] * (1 - share);
    const added = sizes[at] * share;
    const next = [...sizes];
    next.splice(at, 1, ...(before ? [added, kept] : [kept, added]));
    return withProp(node, 'sizes', next);
  });
  return { nodes, edges };
}

function insertBeside(
  scope: Scope,
  anchor: string,
  side: Side,
  node: Node
): Scope {
  // Beside a tab is beside the tabs it is one of.
  const holder = scope.nodes.find((n) => n.name === parentOf(scope, anchor));
  if (holder?.type === TABS) anchor = holder.name;
  const direction: Direction =
    side === 'left' || side === 'right' ? 'row' : 'column';
  const before = side === 'left' || side === 'up';
  const container = scope.nodes.find((n) => n.name === parentOf(scope, anchor));
  const withNode: Scope = { nodes: [...scope.nodes, node], edges: scope.edges };
  if (
    container?.type === SPLIT &&
    prop(container, 'direction', 'row') === direction
  ) {
    return placeBeside(withNode, anchor, node.name, before, 0.5);
  }
  // Wrap the anchor in a new split that takes its place.
  const split: Node = {
    name: nextName(withNode, 'split1'),
    type: SPLIT,
    props: [
      { name: 'direction', type: 'string', value: direction },
      { name: 'sizes', type: 'json', value: [1, 1] },
    ],
  };
  const edges = withNode.edges.map((e) =>
    e.src.node === anchor ? { ...e, src: { ...e.src, node: split.name } } : e
  );
  const pair = before ? [node.name, anchor] : [anchor, node.name];
  return {
    nodes: [...withNode.nodes, split],
    edges: [...edges, ...pair.map((child) => edge(child, split.name))],
  };
}

// Removes `name` from its container. A split left with one child gives its
// place to that child.
function detach(scope: Scope, name: string): Scope {
  const container = scope.nodes.find((n) => n.name === parentOf(scope, name));
  const at = container ? childrenOf(scope, container.name).indexOf(name) : -1;
  let next: Scope = {
    nodes: scope.nodes.map((node) =>
      node === container && node.type === SPLIT
        ? withProp(
            node,
            'sizes',
            sizesOf(scope, node).filter((_, i) => i !== at)
          )
        : node
    ),
    edges: scope.edges.filter((e) => e.src.node !== name),
  };
  if (container?.type !== SPLIT && container?.type !== TABS) return next;
  const rest = childrenOf(next, container.name);
  if (rest.length > 1) return next;
  next = {
    nodes: next.nodes.filter((n) => n.name !== container.name),
    edges: next.edges
      .filter((e) => e.dst.node !== container.name)
      .map((e) =>
        e.src.node === container.name && rest[0]
          ? { ...e, src: { ...e.src, node: rest[0] } }
          : e
      )
      .filter((e) => e.src.node !== container.name),
  };
  return next;
}

// The child of a tabs node that is shown: the one used last.
function shownTab(
  scope: Scope,
  tabs: Node,
  recent: string[] = []
): string | undefined {
  const names = childrenOf(scope, tabs.name);
  const used = (name: string) => {
    const node = scope.nodes.find((n) => n.name === name);
    const at = node ? recent.indexOf(prop(node, 'id', '')) : -1;
    return at < 0 ? Infinity : at;
  };
  return [...names].sort((a, b) => used(a) - used(b))[0];
}

function subtree(scope: Scope, name: string): string[] {
  return [
    name,
    ...childrenOf(scope, name).flatMap((child) => subtree(scope, child)),
  ];
}

function firstPane(scope: Scope, name: string | undefined): string | null {
  if (!name) return null;
  const node = scope.nodes.find((n) => n.name === name);
  if (!node) return null;
  if (node.type === TABS) return firstPane(scope, shownTab(scope, node));
  if (node.type !== SPLIT) return name;
  return firstPane(scope, childrenOf(scope, name)[0]);
}

export function firstFocus(graph: Graph, scope: string): string | null {
  const current = scopeAt(graph, scope);
  const name = firstPane(current, childrenOf(current, ROOT)[0]);
  return name ? join(scope, name) : null;
}

export type NewPane = { kind: string; context?: PaneContext; name?: string };

// Not crypto.randomUUID: browsers hide it on plain http origins.
const newId = () =>
  Array.from(globalThis.crypto.getRandomValues(new Uint8Array(12)), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');

function paneNode(scope: Scope, pane: NewPane): Node {
  return {
    name: nextName(scope, pane.name ?? pane.kind),
    type: `${PANE}${pane.kind}`,
    props: [
      { name: 'id', type: 'string', value: newId() },
      { name: 'context', type: 'json', value: (pane.context ?? {}) as Json },
    ],
  };
}

export function insertPane(
  state: WorkspaceState,
  anchor: string | null | undefined,
  side: Side,
  pane: NewPane
): WorkspaceState {
  const target = anchor ?? state.view.focus;
  const scopePath = target ? parentScope(target) : state.view.scope;
  const scope = scopeAt(state.graph, scopePath);
  const node = paneNode(scope, pane);
  let graph: Graph;
  if (!childrenOf(scope, ROOT).length) {
    graph = updateScope(state.graph, scopePath, (s) => ({
      nodes: [...s.nodes, node],
      edges: [...s.edges, edge(node.name, ROOT)],
    }));
  } else {
    const name = requireNode(state.graph, target).name;
    graph = updateScope(state.graph, scopePath, (s) =>
      insertBeside(s, name, side, node)
    );
  }
  // The new pane is the one in use, so its group is the one on screen.
  return {
    graph,
    view: {
      ...state.view,
      scope: scopePath,
      focus: join(scopePath, node.name),
    },
  };
}

export function closeNode(
  state: WorkspaceState,
  target?: string | null
): WorkspaceState {
  const address = target ?? state.view.focus;
  const node = requireNode(state.graph, address);
  const scopePath = parentScope(address);
  const scope = scopeAt(state.graph, scopePath);
  const gone = new Set(subtree(scope, node.name));
  const left = scope.nodes.filter(
    (n) =>
      !gone.has(n.name) &&
      ![SPLIT, TABS, FOLDER, CONTEXT].includes(n.type) &&
      n.name !== ROOT
  );
  if (!left.length && scopePath === '/')
    fail('last_pane', 'The last pane cannot be closed.');
  const graph = updateScope(state.graph, scopePath, (s) => {
    const next = detach(s, node.name);
    return {
      nodes: next.nodes.filter((n) => !gone.has(n.name)),
      edges: next.edges.filter(
        (e) => !gone.has(e.src.node) && !gone.has(e.dst.node)
      ),
    };
  });
  // The view may point inside what was closed: a split takes its panes and
  // groups with it, and their addresses do not start with the split's.
  let viewScope = state.view.scope;
  while (viewScope !== '/' && nodeAt(graph, viewScope)?.type !== GROUP)
    viewScope = parentScope(viewScope);
  const focusKept =
    viewScope === state.view.scope &&
    state.view.focus &&
    nodeAt(graph, state.view.focus);
  return {
    graph,
    view: {
      ...state.view,
      scope: viewScope,
      focus: focusKept
        ? state.view.focus
        : (lastUsed(graph, viewScope, state.view.recent) ??
          firstFocus(graph, viewScope)),
    },
  };
}

// The pane in a group that was in use most recently.
function lastUsed(
  graph: Graph,
  scope: string,
  recent: string[] = []
): string | null {
  const panes = allPanes(graph).filter((p) => parentScope(p.address) === scope);
  for (const id of recent) {
    const pane = panes.find((p) => p.id === id);
    if (pane) return pane.address;
  }
  return null;
}

// Default: a file opens in an editor or a preview that shows its own
// process, not in a tree, a terminal or a follower.
export const targetable = (pane: Pick<PaneEntry, 'kind' | 'context'>) =>
  pane.context.targetable ??
  (['editor', 'preview'].includes(pane.kind) &&
    !pane.context.process &&
    !pane.context.panel);

export const ACTIVE = '@active';
export const FOLLOW = '@follow:';

// Keeps the pointers true after any change: the tab in use is the one shown,
// the target and the active process are panes that still exist, and a pane
// that followed or linked to a closed pane is let go.
export function pointed(state: WorkspaceState): WorkspaceState {
  let graph = state.graph;
  let panes = allPanes(graph);
  const ids = new Set(panes.map((p) => p.id));
  for (const pane of panes) {
    const { process, linkTo } = pane.context;
    const patch: Partial<PaneContext> = {};
    if (process?.startsWith(FOLLOW) && !ids.has(process.slice(FOLLOW.length)))
      patch.process = ACTIVE;
    if (linkTo && !ids.has(linkTo)) patch.linkTo = undefined;
    if ('process' in patch || 'linkTo' in patch)
      graph = setContext(
        { graph, view: state.view },
        pane.address,
        patch
      ).graph;
  }
  if (graph !== state.graph) panes = allPanes(graph);
  const { view } = state;
  const focused = panes.find((p) => p.address === view.focus);
  const recent = [
    ...(focused ? [focused.id] : []),
    ...(view.recent ?? []).filter((id) => ids.has(id) && id !== focused?.id),
  ];
  const first = (fits: (pane: PaneEntry) => boolean) =>
    recent.map((id) => panes.find((p) => p.id === id)).find(fits)?.id ??
    panes.find((p) => parentScope(p.address) === view.scope && fits(p))?.id ??
    null;
  const target = first(targetable);
  const active = first((pane) => !pane.context.process);
  const same =
    graph === state.graph &&
    target === (view.target ?? null) &&
    active === (view.active ?? null) &&
    recent.length === (view.recent ?? []).length &&
    recent.every((id, at) => id === view.recent?.[at]);
  return same ? state : { graph, view: { ...view, target, active, recent } };
}

// What a pane is called on screen: the file it shows, since a preview tab
// keeps its name (its address) while the file in it changes.
export const labelOf = (pane: Pick<PaneEntry, 'name' | 'context'>) =>
  pane.context.title ??
  (pane.context.resource?.kind === 'file'
    ? pane.context.resource.id.split('/').at(-1) || pane.name
    : pane.name);

// The pane a follower shows the folder, resource and selection of.
export function leaderOf(
  state: WorkspaceState,
  pane: PaneEntry,
  seen: string[] = []
): PaneEntry | null {
  const { process } = pane.context;
  if (!process) return pane;
  const id = process.startsWith(FOLLOW)
    ? process.slice(FOLLOW.length)
    : state.view.active;
  const leader = allPanes(state.graph).find((p) => p.id === id) ?? null;
  // A pane that began to follow after it was followed: go on to its leader.
  if (leader?.context.process && !seen.includes(leader.id))
    return leaderOf(state, leader, [...seen, pane.id]);
  return leader;
}

// A follower as its body sees it: itself, showing its leader's process.
export function followed(state: WorkspaceState, pane: PaneEntry): PaneEntry {
  if (!pane.context.process) return pane;
  const leader = leaderOf(state, pane);
  const { cwd, resource } = leader?.context ?? {};
  // One selected file stands for the resource of a pane that has none.
  const selection = selectionOf(state, pane);
  const picked =
    selection.length === 1 ? { kind: 'file', id: selection[0] } : undefined;
  return {
    ...pane,
    context: { ...pane.context, cwd, resource: resource ?? picked },
  };
}

// What is selected in a pane's process: file paths. It is what the pane
// shows, so it is kept under /workspace and is not an undo step.
export function selectionOf(state: WorkspaceState, pane: PaneEntry): string[] {
  const leader = leaderOf(state, pane);
  const all = viewOf<Record<string, string[]>>(state, 'selection');
  return (leader && all?.[leader.id]) || [];
}

export function select(
  state: WorkspaceState,
  target: string | null | undefined,
  paths: string[]
): WorkspaceState {
  const address = target ?? state.view.focus;
  requireNode(state.graph, address);
  const pane = allPanes(state.graph).find((p) => p.address === address);
  const leader = pane && leaderOf(state, pane);
  if (!leader) fail('invalid_target', 'Select in a pane.');
  const all = viewOf<Record<string, string[]>>(state, 'selection') ?? {};
  return setAt(
    state,
    '/workspace/selection',
    shown('selection', { ...all, [leader.id]: paths })
  );
}

// The other tabs of the tab group a pane is in.
export function tabsWith(state: WorkspaceState, address: string): PaneEntry[] {
  const scopePath = parentScope(address);
  const scope = scopeAt(state.graph, scopePath);
  const holder = scope.nodes.find(
    (n) => n.name === parentOf(scope, leaf(address))
  );
  if (holder?.type !== TABS) return [];
  const names = childrenOf(scope, holder.name);
  return allPanes(state.graph).filter(
    (p) =>
      parentScope(p.address) === scopePath &&
      p.address !== address &&
      names.includes(p.name)
  );
}

// Adds a pane as a tab beside `anchor`, which becomes a tab if it was not.
export function insertTab(
  state: WorkspaceState,
  anchor: string,
  pane: NewPane
): WorkspaceState {
  const scopePath = parentScope(anchor);
  const scope = scopeAt(state.graph, scopePath);
  const at = requireNode(state.graph, anchor);
  if (!isPane(at)) fail('invalid_target', 'A tab opens beside a pane.');
  const node = paneNode(scope, pane);
  const graph = updateScope(state.graph, scopePath, (s) => {
    const holder = s.nodes.find((n) => n.name === parentOf(s, at.name));
    const withNode = { nodes: [...s.nodes, node], edges: s.edges };
    if (holder?.type === TABS)
      return placeBeside(withNode, at.name, node.name, false, 0.5);
    const tabs: Node = { name: nextName(withNode, 'tabs1'), type: TABS };
    return {
      nodes: [...withNode.nodes, tabs],
      edges: [
        ...withNode.edges.map((e) =>
          e.src.node === at.name
            ? { ...e, src: { ...e.src, node: tabs.name } }
            : e
        ),
        edge(at.name, tabs.name),
        edge(node.name, tabs.name),
      ],
    };
  });
  return {
    graph,
    view: {
      ...state.view,
      scope: scopePath,
      focus: join(scopePath, node.name),
    },
  };
}

export function movePane(
  state: WorkspaceState,
  target: string | null | undefined,
  anchor: string,
  side: Side
): WorkspaceState {
  const address = target ?? state.view.focus;
  const node = requireNode(state.graph, address);
  const other = requireNode(state.graph, anchor);
  const scopePath = parentScope(address);
  if (parentScope(anchor) !== scopePath)
    fail('other_scope', 'Move works inside one group. Enter the group first.');
  if (node.name === other.name)
    fail('same_pane', 'A pane cannot move beside itself.');
  const scope = scopeAt(state.graph, scopePath);
  if (subtree(scope, node.name).includes(other.name))
    fail('inside_itself', 'A split cannot move inside itself.');
  // Taking the pane out of a two-child split removes that split; its other
  // child then stands where the split stood.
  const container = parentOf(scope, node.name);
  const siblings = container ? childrenOf(scope, container) : [];
  const anchorName =
    other.name === container &&
    (other.type === SPLIT || other.type === TABS) &&
    siblings.length === 2
      ? siblings.find((name) => name !== node.name)
      : other.name;
  const graph = updateScope(state.graph, scopePath, (s) => {
    const detached = detach(s, node.name);
    const without = {
      nodes: detached.nodes.filter((n) => n !== node),
      edges: detached.edges,
    };
    return insertBeside(without, anchorName, side, node);
  });
  return { graph, view: { ...state.view, focus: address } };
}

// Opens a terminal along the bottom of the group on screen, or closes it.
export function toggleTerminal(state: WorkspaceState): WorkspaceState {
  const scopePath = state.view.scope;
  const scope = scopeAt(state.graph, scopePath);
  const open = scope.nodes.find((n) => isPane(n) && contextOf(n).panel);
  if (open) {
    const back = state.view.focus;
    const closed = closeNode(state, join(scopePath, open.name));
    return back && nodeAt(closed.graph, back)
      ? { ...closed, view: { ...closed.view, focus: back } }
      : closed;
  }
  const top = childrenOf(scope, ROOT)[0];
  const focused = state.view.focus && nodeAt(state.graph, state.view.focus);
  const cwd = focused && isPane(focused) ? contextOf(focused).cwd : undefined;
  const next = insertPane(state, top ? join(scopePath, top) : null, 'down', {
    kind: 'terminal',
    name: 'panel',
    context: cwd ? { cwd, panel: true } : { panel: true },
  });
  const split = parentOf(
    scopeAt(next.graph, scopePath),
    leaf(next.view.focus ?? '')
  );
  return split && split !== ROOT
    ? resizeSplit(next, join(scopePath, split), [7, 3])
    : next;
}

export function resizeSplit(
  state: WorkspaceState,
  split: string,
  sizes: number[]
): WorkspaceState {
  const node = requireNode(state.graph, split);
  const scopePath = parentScope(split);
  if (node.type !== SPLIT) fail('not_a_split', `${split} is not a split.`);
  const count = childrenOf(scopeAt(state.graph, scopePath), node.name).length;
  if (
    sizes.length !== count ||
    sizes.some((size) => !(size > 0 && Number.isFinite(size)))
  )
    fail('invalid_args', `${split} needs ${count} sizes above zero.`);
  const graph = updateScope(state.graph, scopePath, (s) => ({
    edges: s.edges,
    nodes: s.nodes.map((n) =>
      n.name === node.name ? withProp(n, 'sizes', sizes) : n
    ),
  }));
  return { ...state, graph };
}

// Pane props that set can change, with the values each one allows.
const PANE_PROPS: Record<string, string[] | null> = {
  cwd: null,
  title: null,
  renderer: ['visual', 'terminal'],
  terminalMode: ['command', 'shell'],
};

// One prop on one node: a split's sizes or direction, or a field of a
// pane's context. A drag ends by setting what it already shows.
export function setProp(
  state: WorkspaceState,
  target: string | null | undefined,
  name: string,
  value: Json
): WorkspaceState {
  const address = target ?? state.view.focus;
  const node = requireNode(state.graph, address);
  if (node.type === SPLIT && name === 'sizes') {
    // A terminal line gives text such as "1,3".
    const sizes =
      typeof value === 'string' ? value.split(',').map(Number) : value;
    if (!Array.isArray(sizes) || sizes.some((v) => typeof v !== 'number'))
      fail('invalid_args', 'sizes is a list of numbers, for example 1,3.');
    return resizeSplit(state, address as string, sizes as number[]);
  }
  if (node.type === SPLIT && name === 'direction') {
    if (value !== 'row' && value !== 'column')
      fail('invalid_args', 'direction is row or column.');
    const graph = updateScope(
      state.graph,
      parentScope(address as string),
      (s) => ({
        edges: s.edges,
        nodes: s.nodes.map((n) =>
          n.name === node.name ? withProp(n, 'direction', value) : n
        ),
      })
    );
    return { ...state, graph };
  }
  if (isPane(node) && name === 'targetable') {
    if (![true, false, 'true', 'false'].includes(value as string))
      fail('invalid_args', 'targetable is true or false.');
    return setContext(state, address, {
      targetable: value === true || value === 'true',
    });
  }
  if (isPane(node) && name in PANE_PROPS && typeof value === 'string') {
    const allowed = PANE_PROPS[name];
    if (allowed && !allowed.includes(value))
      fail('invalid_args', `${name} is one of: ${allowed.join(', ')}.`);
    return setContext(state, address, { [name]: value });
  }
  const known =
    node.type === SPLIT
      ? ['sizes', 'direction']
      : node.type === TABS
        ? []
        : [...Object.keys(PANE_PROPS), 'targetable'];
  return fail(
    'invalid_args',
    `${address} has no "${name}" to set to that. It has: ${known.join(', ')}.`
  );
}

export function setContext(
  state: WorkspaceState,
  target: string | null | undefined,
  patch: PaneContext
): WorkspaceState {
  const address = target ?? state.view.focus;
  const node = requireNode(state.graph, address);
  if (!isPane(node)) fail('not_a_pane', `${address} is not a pane.`);
  // A field set to undefined is taken away.
  const context = Object.fromEntries(
    Object.entries({ ...contextOf(node), ...patch }).filter(
      ([, value]) => value !== undefined
    )
  ) as Json;
  const graph = updateScope(state.graph, parentScope(address), (s) => ({
    edges: s.edges,
    nodes: s.nodes.map((n) =>
      n.name === node.name ? withProp(n, 'context', context) : n
    ),
  }));
  return { ...state, graph };
}

// Moves a pane or a split, with everything under it, into a new group.
export function groupNode(
  state: WorkspaceState,
  target: string | null | undefined,
  name?: string
): WorkspaceState {
  const asked = target ?? state.view.focus;
  const at = requireNode(state.graph, asked);
  const scopePath = parentScope(asked);
  const scope = scopeAt(state.graph, scopePath);
  // A group is not a tab: grouping a tab groups the tabs it is one of.
  const holder = scope.nodes.find((n) => n.name === parentOf(scope, at.name));
  const node = holder?.type === TABS ? holder : at;
  const inside = new Set(subtree(scope, node.name));
  const group: Node = {
    name: nextName(scope, name ?? 'group'),
    type: GROUP,
    nodes: [rootNode(), ...scope.nodes.filter((n) => inside.has(n.name))],
    edges: [
      ...scope.edges.filter(
        (e) => inside.has(e.src.node) && inside.has(e.dst.node)
      ),
      edge(node.name, ROOT),
    ],
  };
  const graph = updateScope(state.graph, scopePath, (s) => ({
    nodes: [...s.nodes.filter((n) => !inside.has(n.name)), group],
    edges: s.edges
      .filter((e) => !(inside.has(e.src.node) && inside.has(e.dst.node)))
      .map((e) =>
        e.src.node === node.name
          ? { ...e, src: { ...e.src, node: group.name } }
          : e
      ),
  }));
  const groupAddress = join(scopePath, group.name);
  // Everything that moved has a new address under the group.
  const moved = (address: string | null) => {
    if (!address) return address;
    for (const name of inside) {
      const old = join(scopePath, name);
      if (address === old || address.startsWith(`${old}/`))
        return join(groupAddress, name) + address.slice(old.length);
    }
    return address;
  };
  const viewScope = moved(state.view.scope);
  return {
    graph,
    view:
      viewScope === state.view.scope
        ? { ...state.view, scope: viewScope, focus: groupAddress }
        : { ...state.view, scope: viewScope, focus: moved(state.view.focus) },
  };
}

export function enter(
  state: WorkspaceState,
  target?: string | null
): WorkspaceState {
  const address = target ?? state.view.focus;
  const node = requireNode(state.graph, address);
  if (node.type !== GROUP)
    fail(
      'not_a_group',
      `${address} is not a group. Only a group can be entered.`
    );
  return {
    ...state,
    view: {
      ...state.view,
      scope: address,
      focus: firstFocus(state.graph, address),
    },
  };
}

export function up(state: WorkspaceState): WorkspaceState {
  if (state.view.scope === '/')
    fail('at_root', 'Already at the top of the workspace.');
  return {
    ...state,
    view: {
      ...state.view,
      scope: parentScope(state.view.scope),
      focus: state.view.scope,
    },
  };
}

export function focus(state: WorkspaceState, target: string): WorkspaceState {
  const order = focusOrder(state.graph, state.view.scope);
  if (target === 'next' || target === 'prev') {
    if (!order.length) fail('no_target', 'There is nothing to focus.');
    const at = order.indexOf(state.view.focus ?? '');
    const step = target === 'next' ? 1 : -1;
    return {
      ...state,
      view: {
        ...state.view,
        focus: order[(at + step + order.length) % order.length],
      },
    };
  }
  // A pane's children are saved data, not a scope the workspace can render.
  scopeAt(state.graph, parentScope(target));
  const node = requireNode(state.graph, target);
  if (node.type === TABS) {
    const shown = shownTab(
      scopeAt(state.graph, parentScope(target)),
      node,
      state.view.recent
    );
    return focus(state, join(parentScope(target), shown ?? ''));
  }
  if (!isPane(node) && node.type !== GROUP && node.type !== SPLIT)
    fail(
      'invalid_target',
      'Focus a pane, split or group in the workspace layout.'
    );
  return {
    ...state,
    view: { ...state.view, scope: parentScope(target), focus: target },
  };
}

export function layoutOf(graph: Graph, scopePath: string): LayoutNode | null {
  const scope = scopeAt(graph, scopePath);
  const recent = viewFrom(graph).recent;
  function build(name: string): LayoutNode {
    const node = scope.nodes.find((n) => n.name === name);
    const address = join(scopePath, name);
    if (node.type === SPLIT)
      return {
        type: 'split',
        address,
        name,
        direction: prop<Direction>(node, 'direction', 'row'),
        sizes: sizesOf(scope, node),
        children: childrenOf(scope, name).map(build),
      };
    if (node.type === TABS)
      return {
        type: 'tabs',
        address,
        name,
        active: shownTab(scope, node, recent) ?? '',
        children: childrenOf(scope, name).map(build),
      };
    if (node.type === GROUP)
      return { type: 'group', address, name, panes: countPanes(node) };
    return {
      type: 'pane',
      address,
      id: prop(node, 'id', address),
      name,
      kind: paneKind(node),
      context: contextOf(node),
    };
  }
  const top = childrenOf(scope, ROOT)[0];
  return top ? build(top) : null;
}

function countPanes(node: Node): number {
  return (node.nodes ?? []).reduce(
    (sum, child) =>
      sum + (isPane(child) ? 1 : child.type === GROUP ? countPanes(child) : 0),
    0
  );
}

function focusOrder(graph: Graph, scopePath: string): string[] {
  const out: string[] = [];
  (function walk(node: LayoutNode | null) {
    if (!node) return;
    if (node.type === 'split') node.children.forEach(walk);
    else if (node.type === 'tabs')
      walk(node.children.find((child) => child.name === node.active) ?? null);
    else out.push(node.address);
  })(layoutOf(graph, scopePath));
  return out;
}

export type PaneEntry = {
  address: string;
  // Stays the same when the pane moves into a group and its address changes.
  id: string;
  name: string;
  kind: string;
  context: PaneContext;
};

// Every pane in the workspace, in every group.
export function allPanes(graph: Graph): PaneEntry[] {
  const out: PaneEntry[] = [];
  (function walk(scope: Scope, path: string) {
    for (const node of scope.nodes) {
      const address = join(path, node.name);
      if (isPane(node))
        out.push({
          address,
          id: prop(node, 'id', address),
          name: node.name,
          kind: paneKind(node),
          context: contextOf(node),
        });
      else if (node.type === GROUP)
        walk({ nodes: node.nodes ?? [], edges: node.edges ?? [] }, address);
    }
  })(graph, '/');
  return out;
}

export function outline(graph: Graph, scopePath = '/'): string[] {
  const lines: string[] = [];
  (function walk(node: LayoutNode | null, depth: number) {
    if (!node) return;
    const pad = '  '.repeat(depth);
    if (node.type === 'split') {
      lines.push(
        `${pad}${node.name}/  ${node.direction} ${node.sizes.map((s) => +s.toFixed(2)).join(':')}`
      );
      node.children.forEach((child) => walk(child, depth + 1));
    } else if (node.type === 'tabs') {
      lines.push(`${pad}${node.name}/  tabs, showing ${node.active}`);
      node.children.forEach((child) => walk(child, depth + 1));
    } else if (node.type === 'group') {
      lines.push(`${pad}${node.name}/  group, ${node.panes} panes`);
    } else {
      const { cwd, resource, renderer, preview, process } = node.context;
      const detail = [
        resource && `${resource.kind}:${resource.id}`,
        cwd && `cwd=${cwd}`,
        renderer,
        preview && 'preview',
        process && `process=${process}`,
      ]
        .filter(Boolean)
        .join('  ');
      lines.push(
        `${pad}${node.name}  ${node.kind}${detail ? `  ${detail}` : ''}`
      );
    }
  })(layoutOf(graph, scopePath), 0);
  return lines;
}
