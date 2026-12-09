import {
  checkProp,
  type CommandSpec,
  derivePropDefinitions,
  folder,
  folderOf,
  allPanes,
  insertPane,
  nodeAt,
  parentScope,
  GRAPH_INPUT,
  GRAPH_OUTPUT,
  GRAPH_PROP,
  type Json,
  paramsOf,
  bind,
  parseScript,
  promoteParam,
  portNameOf,
  propNameOf,
  refOf,
  resolveRef,
  type Scope,
  SUBNET,
  unpromoteParam,
  type Layout,
  type Selected,
  setAt,
  shown,
  storedOf,
  valueAt,
  viewOf,
  withProp,
  withRef,
  WorkspaceError,
  type WorkspaceState,
  defineSubnet,
  definitionsOf,
  instanceToSubnet,
  setDefinitions,
} from '@constructive-desktop/plugin-workspace/kit';
import { plainValue, storedValue } from '@fbp/spec';
import type { Graph, Node, NodeDefinition } from '@fbp/types';

import {
  addable,
  ASSET,
  BOUNDARY,
  definitionOf,
  evaluate,
  definitionFor,
  CONTEXT,
  COMMAND,
  typeId,
  outOf,
  ID,
  pathOf,
  refsIn,
  sourceOf,
  typeName,
  typeOf,
} from './nodes.ts';

export { ID };
export const CANVAS = 'graph.canvas';

// The flow the canvas shows. Its nodes and wires are a folder of the
// workspace graph (/graph/price), so only commands change them and they undo,
// save and load with the panes. What is selected and the last results are how
// it is shown, so they are kept in the workspace context (/workspace/graph):
// saved with the rest, and not an undo step.
export type FlowDoc = {
  // An external subnet is viewed in place, never copied into /graph.
  source?: string;
  // The level of the flow being looked at: the whole flow, or the inside of
  // the subnet at `scope`. Every command acts on this level.
  graph: Graph;
  // The whole flow.
  root: Graph;
  // The subnet being looked into, as its path in the flow (pricing, or
  // pricing/tax), and '' for the top.
  scope: string;
  selected: string | null;
  // The value of each node after the last run, until the flow changes.
  values: Record<string, Json> | null;
  // The subnets made into types, which the instances in the flow run.
  types: NodeDefinition[];
};

type FlowView = Pick<FlowDoc, 'selected' | 'values' | 'scope' | 'source'>;

// The subnets made into types: the graph's own definitions.
const typesOf = (state: WorkspaceState) =>
  definitionsOf(state).filter((d) => d.context === CONTEXT);

// What @fbp/spec refuses is refused as a command is.
const converted = (convert: () => Graph): Graph => {
  try {
    return convert();
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
};

// The workspace after @fbp/spec converted in it: the flow as it now is, and
// the definitions of the graph.
const withTypes = (state: WorkspaceState, made: Graph): WorkspaceState => {
  const flow = made.nodes.find((n) => n.name === ID);
  return setAt(
    setDefinitions(state, made.definitions ?? []),
    `/${ID}`,
    folder(ID, { nodes: flow?.nodes ?? [], edges: flow?.edges ?? [] })
  );
};

const names = (scope: string) => scope.split('/').filter(Boolean);

// A subnet may inherit its context from any ancestor, including the root.
function contextAt(state: WorkspaceState, source: string) {
  for (let path = source; path !== '/'; path = parentScope(path)) {
    const context = nodeAt(state.graph, path)?.context;
    if (context) return context;
  }
  return state.graph.context;
}

// The subnet at a path of the flow, when there is one.
function subnetAt(root: Scope, scope: string): Node | undefined {
  let found: Node | undefined;
  let level = root;
  for (const name of names(scope)) {
    found = level.nodes.find((n) => n.name === name && n.type === SUBNET);
    if (!found) return undefined;
    level = { nodes: found.nodes ?? [], edges: found.edges ?? [] };
  }
  return found;
}

export const flowOf = (state: WorkspaceState): FlowDoc => {
  // The flow as a graph of its own, of the context its definitions are of.
  const view = viewOf<FlowView>(state, ID);
  const external = view?.source && nodeAt(state.graph, view.source);
  const context = external ? contextAt(state, view.source) : CONTEXT;
  const types = definitionsOf(state).filter((d) => d.context === context);
  const root: Graph = external
    ? {
        context,
        nodes: external.nodes ?? [],
        edges: external.edges ?? [],
        definitions: types,
      }
    : {
        name: 'flow',
        context: CONTEXT,
        ...folderOf(state, ID),
        ...(types.length ? { definitions: types } : {}),
      };
  // A subnet that is gone (an undo took it away) shows the top again.
  const inside = view?.scope ? subnetAt(root, view.scope) : undefined;
  return {
    selected: null,
    values: null,
    ...view,
    source: external ? view.source : undefined,
    types,
    root,
    scope: inside ? view.scope : '',
    graph: inside
      ? { name: inside.name, nodes: inside.nodes, edges: inside.edges }
      : root,
  };
};

// The flow with one of its levels put in place of what was there.
function within(root: Scope, scope: string, level: Scope): Scope {
  const [name, ...rest] = names(scope);
  if (!name) return { nodes: level.nodes, edges: level.edges };
  return {
    edges: root.edges,
    nodes: root.nodes.map((n) =>
      n.name === name
        ? {
            ...n,
            ...within(
              { nodes: n.nodes ?? [], edges: n.edges ?? [] },
              rest.join('/'),
              level
            ),
          }
        : n
    ),
  };
}

const fail = (message: string): never => {
  throw new WorkspaceError('invalid_args', message);
};

// Keeps a level of the flow (the one `doc.scope` names) and how it is shown.
const save = (state: WorkspaceState, doc: Omit<FlowDoc, 'root' | 'types'>) => {
  const now = flowOf(state);
  const level = subnetAt(now.root, doc.scope) ?? now.root;
  const changed =
    doc.graph.nodes !== level.nodes || doc.graph.edges !== level.edges;
  if (changed && now.source)
    throw new WorkspaceError(
      'read_only',
      'Edit this scene in its owning pane. The graph shows the same saved scene, not a copy.'
    );
  return setAt(
    changed
      ? setAt(
          state,
          `/${ID}`,
          folder(ID, within(now.root, doc.scope, doc.graph))
        )
      : state,
    `/workspace/${ID}`,
    shown(ID, {
      selected: doc.selected,
      values: doc.values,
      // Kept only while a subnet is being looked into.
      ...(doc.scope ? { scope: doc.scope } : {}),
      ...(now.source ? { source: now.source } : {}),
    })
  );
};

// A change to the flow makes the last run stale.
const change = (
  state: WorkspaceState,
  graph: Graph,
  selected?: string | null
) =>
  save(state, {
    graph,
    scope: flowOf(state).scope,
    selected: selected === undefined ? flowOf(state).selected : selected,
    values: null,
  });

// The workspace after a change made outside the level looked at, with what
// was computed dropped and `name` selected.
const selectedIn = (state: WorkspaceState, name: string) =>
  change(state, flowOf(state).graph, name);

// Whether a value is a reference to a node of the level at `scope`.
const refers = (value: unknown, scope: string, name: string) => {
  const ref = refOf(value);
  return (
    ref !== null &&
    resolveRef(ref, pathOf(scope)) === `${pathOf(scope)}/${name}`
  );
};

function nodeOf(state: WorkspaceState, name?: string): Node {
  const doc = flowOf(state);
  const wanted = name ?? doc.selected;
  if (!wanted) return fail('No node is selected.');
  return (
    doc.graph.nodes.find((node) => node.name === wanted) ??
    fail(`The flow has no node "${wanted}".`)
  );
}

// Whether a value would come back into the node it leaves, by a wire or by
// a parameter that refers to another node.
function loops(graph: Graph, scope: string, from: string, to: string): boolean {
  const all = [...graph.edges, ...refsIn(graph, scope)];
  const seen = new Set<string>();
  const reaches = (name: string): boolean =>
    name === from ||
    (!seen.has(name) &&
      Boolean(seen.add(name)) &&
      all.some((e) => e.src.node === name && reaches(e.dst.node)));
  return reaches(to);
}

const nodes = (_: string, state: WorkspaceState) =>
  flowOf(state).graph.nodes.map((node) => ({
    value: node.name,
    detail: node.type,
  }));

const node = {
  type: 'string',
  description: 'A node. Default: the selected node.',
} as const;

// "total.b" is input b of node total; "total" alone is its first free input.
function inputOf(state: WorkspaceState, text: string) {
  const [name, port, ...rest] = text.split('.');
  if (port === '' || rest.length) fail(`"${text}" is not node.input.`);
  const target = nodeOf(state, name);
  const { inputs } = typeOf(target, typesOf(state));
  const { graph } = flowOf(state);
  const free = inputs.find((input) => !sourceOf(graph, name, input));
  if (port ? !inputs.includes(port) : !inputs.length)
    return fail(
      port ? `${name} has no input "${port}".` : `${name} takes no input.`
    );
  return { node: name, port: port ?? free ?? inputs[0] };
}

const place = (n: Node) => ({
  x: Number(n.meta?.x ?? 0),
  y: Number(n.meta?.y ?? 0),
});

// node.parameter, as the node and the definition of the parameter.
function paramOf(state: WorkspaceState, text: unknown) {
  const [name, key, ...rest] = String(text).split('.');
  if (!key || rest.length) fail(`"${text}" is not node.parameter.`);
  const target = nodeOf(state, name);
  const def =
    typeOf(target, typesOf(state)).props.find((p) => p.name === key) ??
    fail(`A ${target.type} node has no parameter "${key}".`);
  return { target, def };
}

// The parameters there are to promote or demote: none at the top of the flow,
// where there is no subnet to give them to.
const params = (_: string, state: WorkspaceState) => {
  const { graph, scope } = flowOf(state);
  if (!scope) return [];
  return graph.nodes
    .filter((n) => !BOUNDARY.includes(n.type))
    .flatMap((n) =>
      typeOf(n, typesOf(state)).props.map((prop) => ({
        value: `${n.name}.${prop.name}`,
        detail: prop.type,
      }))
    );
};

// Subnets: nodes kept together as one node, with the parameters picked from
// inside it shown as its own.
const SUBNET_COMMANDS: CommandSpec[] = [
  {
    name: 'graph.subnet',
    aliases: ['subnet'],
    summary:
      'Put nodes together in a subnet, for example "subnet pricing --nodes tax,total".',
    positional: ['name'],
    mutates: true,
    args: {
      properties: {
        name: { type: 'string', description: 'Default: subnet and a number.' },
        nodes: {
          type: 'string',
          description: 'Nodes, with commas. Default: the selected node.',
        },
      },
    },
    run: (state, args) => {
      const { graph, scope } = flowOf(state);
      const inside = (
        args.nodes
          ? String(args.nodes).split(',').filter(Boolean)
          : [nodeOf(state).name]
      ).map((n) => nodeOf(state, n));
      const moved = new Set(inside.map((n) => n.name));
      const boundary = inside.find((n) => BOUNDARY.includes(n.type));
      if (boundary)
        fail(
          `${boundary.name} belongs to the subnet it is in and stays there.`
        );
      const taken = new Set(graph.nodes.map((n) => n.name));
      let name = args.name as string;
      for (let n = 1; !name; n++)
        if (!taken.has(`subnet${n}`)) name = `subnet${n}`;
      if (taken.has(name) && !moved.has(name))
        fail(`The flow already has a node "${name}".`);
      if (!/^[\w-]+$/.test(name))
        fail('A node name is letters, digits, - or _.');
      // A parameter that refers across the edge of the subnet would have to
      // be promoted, which is a choice: it is not made here.
      const crossing = refsIn(graph, scope).find(
        (link) => moved.has(link.src.node) !== moved.has(link.dst.node)
      );
      if (crossing)
        fail(
          `${crossing.dst.node}.${crossing.dst.port} refers to ${crossing.src.node}: put both in the subnet, or neither.`
        );
      const coming = graph.edges.filter(
        (e) => !moved.has(e.src.node) && moved.has(e.dst.node)
      );
      const going = graph.edges.filter(
        (e) => moved.has(e.src.node) && !moved.has(e.dst.node)
      );
      // One input for each node outside that feeds it, named after it.
      const sources = [...new Set(coming.map((e) => e.src.node))];
      // A node left outside that sits between two of them would be fed by
      // the subnet and feed it too.
      const links = [...graph.edges, ...refsIn(graph, scope)];
      const reached = new Set<string>();
      const walk = going.map((e) => e.dst.node);
      for (let node = walk.pop(); node; node = walk.pop()) {
        if (reached.has(node) || moved.has(node)) continue;
        reached.add(node);
        for (const link of links)
          if (link.src.node === node) walk.push(link.dst.node);
      }
      const between = sources.find((node) => reached.has(node));
      if (between)
        fail(
          `${between} sits between the nodes of the subnet: put it in too, or leave one of them out.`
        );
      const givers = [...new Set(going.map((e) => e.src.node))];
      if (givers.length > 1)
        fail(
          `A subnet gives one value, and ${givers.join(' and ')} both feed nodes outside it.`
        );
      // With nothing wired out yet, the one node that feeds no other is it.
      const ends = inside.filter(
        (n) => !graph.edges.some((e) => e.src.node === n.name)
      );
      const giver = givers[0] ?? (ends.length === 1 ? ends[0].name : null);
      const clash = [
        ...sources.map((source) => `input_${source}`),
        ...(giver ? ['output_out'] : []),
      ].find((made) => moved.has(made));
      if (clash)
        fail(
          `The subnet would need a node "${clash}" of its own: rename the one there is first.`
        );
      const left = Math.min(...inside.map((n) => place(n).x));
      const top = Math.min(...inside.map((n) => place(n).y));
      const right = Math.max(...inside.map((n) => place(n).x));
      const subnet: Node = {
        name,
        type: SUBNET,
        meta: { x: left, y: top },
        nodes: [
          ...sources.map((source, index) => ({
            name: `input_${source}`,
            type: GRAPH_INPUT,
            props: [{ name: 'portName', type: 'string', value: source }],
            meta: { x: 24, y: 24 + index * 110 },
          })),
          ...inside.map((n) => ({
            ...n,
            meta: {
              ...n.meta,
              x: place(n).x - left + 204,
              y: place(n).y - top + 24,
            },
            // A reference to a node that comes along is written from where
            // it stands, so it holds in the subnet.
            ...(n.props
              ? {
                  props: n.props.map((p) => {
                    const ref = refOf(p.value);
                    const full = ref && resolveRef(ref, pathOf(scope));
                    return full?.startsWith(`${pathOf(scope)}/`) &&
                      moved.has(full.slice(pathOf(scope).length + 1))
                      ? { ...p, value: { ref: `./${full.split('/').pop()}` } }
                      : p;
                  }),
                }
              : {}),
          })),
          ...(giver
            ? [
                {
                  name: 'output_out',
                  type: GRAPH_OUTPUT,
                  props: [{ name: 'portName', type: 'string', value: 'out' }],
                  meta: {
                    x: right - left + 384,
                    y:
                      place(inside.find((n) => n.name === giver) as Node).y -
                      top +
                      24,
                  },
                },
              ]
            : []),
        ],
        edges: [
          ...coming.map((e) => ({
            src: { node: `input_${e.src.node}`, port: 'value' },
            dst: e.dst,
          })),
          ...graph.edges.filter(
            (e) => moved.has(e.src.node) && moved.has(e.dst.node)
          ),
          ...(giver
            ? [
                {
                  src: {
                    node: giver,
                    port: outOf(
                      graph.nodes.find((n) => n.name === giver)!,
                      typesOf(state)
                    ),
                  },
                  dst: { node: 'output_out', port: 'value' },
                },
              ]
            : []),
        ],
      };
      return change(
        state,
        {
          ...graph,
          nodes: [...graph.nodes.filter((n) => !moved.has(n.name)), subnet],
          edges: graph.edges.flatMap((e, index) => {
            const from = moved.has(e.src.node);
            const to = moved.has(e.dst.node);
            if (from && to) return [];
            // A node that fed several of them feeds the subnet once.
            if (to)
              return graph.edges.findIndex(
                (o) => o.src.node === e.src.node && moved.has(o.dst.node)
              ) === index
                ? [{ ...e, dst: { node: name, port: e.src.node } }]
                : [];
            if (from) return [{ ...e, src: { node: name, port: 'out' } }];
            return [e];
          }),
        },
        name
      );
    },
  },
  {
    name: 'graph.dive',
    aliases: ['dive'],
    summary: 'Look inside a subnet. Default: the selected one.',
    positional: ['node'],
    mutates: true,
    args: { properties: { node } },
    complete: (_, state) =>
      flowOf(state)
        .graph.nodes.filter((n) => n.type === SUBNET)
        .map((n) => ({ value: n.name, detail: n.type })),
    run: (state, args) => {
      const doc = flowOf(state);
      const target = nodeOf(state, args.node);
      // An instance has nothing of its own inside: what it runs is its type.
      const definition = definitionOf(target, doc.types);
      if (definition)
        fail(
          `${target.name} is a ${definition.name}, a type: there is nothing inside it to open. "inline ${target.name}" makes it a subnet again.`
        );
      if (target.type !== SUBNET) fail(`${target.name} is not a subnet.`);
      return save(state, {
        ...doc,
        graph: {
          name: target.name,
          nodes: target.nodes ?? [],
          edges: target.edges ?? [],
        },
        scope: doc.scope ? `${doc.scope}/${target.name}` : target.name,
        selected: null,
      });
    },
  },
  {
    name: 'graph.surface',
    aliases: ['surface'],
    summary: 'Go back out of the subnet being looked into.',
    mutates: true,
    args: { properties: {} },
    run: (state) => {
      const doc = flowOf(state);
      const path = names(doc.scope);
      const left = path.pop() ?? fail('This is the top of the flow.');
      const scope = path.join('/');
      const outer = subnetAt(doc.root, scope) ?? doc.root;
      return save(state, {
        ...doc,
        graph: {
          name: 'flow',
          nodes: outer.nodes ?? [],
          edges: outer.edges ?? [],
        },
        scope,
        selected: left,
      });
    },
  },
  {
    name: 'graph.promote',
    aliases: ['promote'],
    summary:
      'Make a parameter of a node a parameter of the subnet it is in, for example "promote tax.rate --label "Tax rate" --min 0 --max 1".',
    positional: ['param'],
    mutates: true,
    args: {
      required: ['param'],
      properties: {
        param: { type: 'string', description: 'node.parameter.' },
        as: {
          type: 'string',
          description: 'Its name on the subnet. Default: the same name.',
        },
        label: { type: 'string', description: 'What its field is called.' },
        group: {
          type: 'string',
          description: 'The section of the window its field is in.',
        },
        row: {
          type: 'string',
          description:
            'Fields of a section with the same row sit side by side.',
        },
        min: { type: 'number', description: 'The least it can be.' },
        max: { type: 'number', description: 'The most it can be.' },
      },
    },
    complete: params,
    run: (state, args) => {
      const doc = flowOf(state);
      const subnet =
        subnetAt(doc.root, doc.scope) ??
        fail(
          'Only a node inside a subnet has a parameter to promote: "dive" into a subnet first.'
        );
      const { target, def } = paramOf(state, args.param);
      if (BOUNDARY.includes(target.type))
        fail(`${target.name} is already part of the subnet's own interface.`);
      const held = target.props?.find((p) => p.name === def.name)?.value;
      if (refOf(held))
        fail(`${args.param} already takes its value from ${refOf(held)}.`);
      const name = (args.as as string) ?? def.name;
      if (!/^[\w-]+$/.test(name))
        fail('A parameter name is letters, digits, - or _.');
      if (derivePropDefinitions(subnet).some((p) => p.name === name))
        fail(
          `${subnet.name} already has a parameter "${name}": name this one with --as.`
        );
      if (doc.graph.nodes.some((n) => n.name === `prop_${name}`))
        fail(`The subnet already has a node "prop_${name}".`);
      const range = {
        ...def.schema,
        ...(args.min === undefined ? {} : { minimum: args.min }),
        ...(args.max === undefined ? {} : { maximum: args.max }),
      };
      if (range.minimum > range.maximum)
        fail('--min must not be more than --max.');
      // The node inside still checks the value against its own range.
      const { minimum, maximum } = def.schema ?? {};
      if (
        (typeof minimum === 'number' && range.minimum < minimum) ||
        (typeof maximum === 'number' && range.maximum > maximum)
      )
        fail(
          `${args.param} takes ${minimum ?? 'any'} to ${maximum ?? 'any'}: the range can be narrower, not wider.`
        );
      // The level in view is a graph of its own to the spec: /label.
      const promoted = promoteParam(
        { nodes: doc.graph.nodes, edges: doc.graph.edges },
        `/${target.name}`,
        def.name,
        {
          definition: {
            ...def,
            schema: Object.keys(range).length ? range : undefined,
          },
          as: name,
          label: args.label,
          group: args.group,
          row: args.row,
        }
      );
      // The parameter node goes to the left of the node it came from.
      const count = doc.graph.nodes.filter((n) => n.type === GRAPH_PROP).length;
      return change(state, {
        ...doc.graph,
        ...promoted,
        nodes: promoted.nodes.map((n) =>
          n.name === `prop_${name}`
            ? { ...n, meta: { x: 24, y: 300 + count * 60 } }
            : n
        ),
      });
    },
  },
  {
    name: 'graph.demote',
    aliases: ['demote'],
    summary:
      'Give a node its own parameter back, with the value the subnet has for it.',
    positional: ['param'],
    mutates: true,
    args: {
      required: ['param'],
      properties: { param: { type: 'string', description: 'node.parameter.' } },
    },
    complete: params,
    run: (state, args) => {
      const doc = flowOf(state);
      const subnet =
        subnetAt(doc.root, doc.scope) ?? fail('This is the top of the flow.');
      const { target, def } = paramOf(state, args.param);
      const ref = refOf(target.props?.find((p) => p.name === def.name)?.value);
      const boundary = doc.graph.nodes.find(
        (n) => n.type === GRAPH_PROP && ref === `./${n.name}`
      );
      if (!boundary) return fail(`${args.param} is not a promoted parameter.`);
      const value = storedOf(subnet, propNameOf(boundary));
      // Fed from outside (promoted again one level up, or referred to another
      // node there), it has no value of its own to leave with the node.
      if (refOf(value))
        fail(
          `${subnet.name}.${propNameOf(boundary)} takes its value from ${refOf(value)} outside: give it a value of its own there first.`
        );
      if (doc.graph.edges.some((e) => e.src.node === boundary.name))
        fail(
          `A wire starts at ${boundary.name}: disconnect it before demoting.`
        );
      // Every node that took the parameter keeps the value the subnet had,
      // and the subnet no longer holds one for it.
      const root = unpromoteParam(
        { nodes: doc.root.nodes, edges: doc.root.edges },
        `/${doc.scope}`,
        propNameOf(boundary)
      );
      const demoted = subnetAt(root, doc.scope) as Node;
      // A reader of another type took the value as its own type (a number
      // node reading text "3" computed 3): the value it keeps is that one.
      const level = {
        ...demoted,
        nodes: (demoted.nodes ?? []).map((node) => {
          const was = doc.graph.nodes.find((n) => n.name === node.name);
          const read = (was?.props ?? []).filter(
            (p) => refOf(p.value) === `./${boundary.name}`
          );
          return read.reduce((kept, { name }) => {
            const own = typeOf(node, doc.types).props.find(
              (p) => p.name === name
            );
            const left = kept.props?.find((p) => p.name === name)?.value;
            return own && left !== undefined
              ? {
                  ...kept,
                  props: kept.props?.map((p) =>
                    p.name === name
                      ? {
                          ...p,
                          value: storedValue(
                            checkProp(own, plainValue(left) as Json)
                          ),
                        }
                      : p
                  ),
                }
              : kept;
          }, node);
        }),
      };
      const next = setAt(
        state,
        `/${ID}`,
        folder(ID, within(root, doc.scope, level as Scope))
      );
      return change(next, flowOf(next).graph);
    },
  },
  {
    name: 'graph.define',
    aliases: ['define'],
    summary:
      'Make a subnet a type: it is kept once, and nodes of that type run it. Default: the selected one.',
    positional: ['node'],
    mutates: true,
    args: {
      properties: {
        node,
        as: { type: 'string', description: 'Default: the name of the subnet.' },
      },
    },
    complete: (_, state) =>
      flowOf(state)
        .graph.nodes.filter((n) => n.type === SUBNET)
        .map((n) => ({ value: n.name, detail: n.type })),
    run: (state, args) => {
      const doc = flowOf(state);
      const target = nodeOf(state, args.node);
      if (target.type !== SUBNET) fail(`${target.name} is not a subnet.`);
      const name = (args.as as string) ?? target.name;
      if (!/^[\w-]+$/.test(name))
        fail('A type name is letters, digits, - or _.');
      if (doc.types.some((type) => typeId(type) === typeName(name)))
        fail(
          `There is already a type "${typeName(name)}": "add-node ${typeName(name)}" adds one, or give this one another name with --as.`
        );
      // The flow is at /graph in the workspace, which is the graph given to
      // @fbp/spec: it refuses a subnet that reads a value outside itself.
      const made = converted(() =>
        defineSubnet(state.graph, `${pathOf(doc.scope)}/${target.name}`, {
          context: CONTEXT,
          category: ASSET,
          name,
        })
      );
      return selectedIn(withTypes(state, made), target.name);
    },
  },
  {
    name: 'graph.inline',
    aliases: ['inline'],
    summary:
      'Make a node of a type a subnet again, with its own copy of what the type holds. Default: the selected one.',
    positional: ['node'],
    mutates: true,
    args: { properties: { node } },
    complete: (_, state) =>
      flowOf(state)
        .graph.nodes.filter((n) => definitionOf(n, typesOf(state)))
        .map((n) => ({ value: n.name, detail: n.type })),
    run: (state, args) => {
      const doc = flowOf(state);
      const target = nodeOf(state, args.node);
      if (!definitionOf(target, doc.types))
        fail(`${target.name} is not a node of a type made from a subnet.`);
      const made = converted(() =>
        instanceToSubnet(state.graph, `${pathOf(doc.scope)}/${target.name}`)
      );
      return selectedIn(withTypes(state, made), target.name);
    },
  },
];

const graphCommandSpecs: CommandSpec[] = [
  {
    name: 'graph.open',
    summary:
      'Open a saved subnet in the Flows pane, or return to the editable flow.',
    mutates: true,
    args: {
      properties: { source: { type: 'string' }, node: { type: 'string' } },
    },
    run: (state, args, ctx) => {
      const source = args.source && nodeAt(state.graph, args.source);
      if (args.source && (!source || !source.nodes || !source.edges))
        throw new WorkspaceError(
          'not_found',
          'The scene subnet no longer exists.'
        );
      const parts = String(args.node ?? '')
        .split('/')
        .filter(Boolean);
      const selected = parts.pop() ?? null;
      let next = setAt(
        state,
        '/workspace/graph',
        shown('graph', {
          ...(source ? { source: args.source, scope: parts.join('/') } : {}),
          selected,
          values: null,
        })
      );
      const pane = allPanes(next.graph).find((p) => p.kind === CANVAS);
      return pane
        ? ctx.run(next, `focus ${JSON.stringify(pane.address)}`)
        : insertPane(next, null, 'right', { kind: CANVAS, name: 'flows' });
    },
  },
  {
    name: 'graph.add',
    aliases: ['add-node'],
    summary:
      'Add a node to the flow, for example "add-node const:number --name price".',
    positional: ['type'],
    mutates: true,
    args: {
      required: ['type'],
      properties: {
        type: {
          type: 'string',
          description:
            'A node type as category:name: math:add, core:subnet, asset:pricing.',
        },
        name: {
          type: 'string',
          description: 'Default: the type and a number.',
        },
        x: { type: 'number' },
        y: { type: 'number' },
      },
    },
    complete: (_, state) => {
      const { types, scope } = flowOf(state);
      return addable(types, scope);
    },
    run: (state, args) => {
      const { graph, scope, types } = flowOf(state);
      // A type is asked for as a node names it: math:add, asset:pricing.
      const asked = addable(types, scope).find(
        (type) => type.value === args.type
      );
      if (!asked)
        return fail(
          BOUNDARY.includes(args.type)
            ? `A ${args.type} node goes inside a subnet: "dive" into one first.`
            : `There is no node type "${args.type}".`
        );
      const { value: kind, stem } = asked;
      const taken = new Set(graph.nodes.map((n) => n.name));
      let name = args.name as string;
      for (let n = 1; !name; n++)
        if (!taken.has(`${stem}${n}`)) name = `${stem}${n}`;
      if (taken.has(name)) fail(`The flow already has a node "${name}".`);
      if (!/^[\w-]+$/.test(name))
        fail('A node name is letters, digits, - or _.');
      // A node with no place given goes under the lowest one.
      const below = Math.max(
        -86,
        ...graph.nodes.map((n) => Number(n.meta?.y ?? 0))
      );
      // A new node stores no properties: each one is its default until set.
      const added: Node = {
        name,
        type: kind,
        meta: {
          x: args.x ?? 24,
          y: args.y ?? below + 110,
        },
        ...(kind === SUBNET ? { nodes: [], edges: [] } : {}),
      };
      return change(state, { ...graph, nodes: [...graph.nodes, added] }, name);
    },
  },
  {
    name: 'graph.remove',
    aliases: ['remove-node'],
    summary: 'Remove a node and its wires.',
    positional: ['node'],
    mutates: true,
    args: { properties: { node } },
    complete: nodes,
    run: (state, args) => {
      const { name } = nodeOf(state, args.node);
      const doc = flowOf(state);
      return change(
        state,
        {
          ...doc.graph,
          // A parameter that referred to it goes back to its default.
          nodes: doc.graph.nodes
            .filter((n) => n.name !== name)
            .map((n) =>
              n.props?.some((p) => refers(p.value, doc.scope, name))
                ? {
                    ...n,
                    props: n.props.filter(
                      (p) => !refers(p.value, doc.scope, name)
                    ),
                  }
                : n
            ),
          edges: doc.graph.edges.filter(
            (edge) => edge.src.node !== name && edge.dst.node !== name
          ),
        },
        doc.selected === name ? null : doc.selected
      );
    },
  },
  {
    name: 'graph.connect',
    aliases: ['connect'],
    summary: 'Wire a node into an input, for example "connect price total.a".',
    positional: ['from', 'to'],
    mutates: true,
    args: {
      required: ['from', 'to'],
      properties: {
        from: {
          type: 'string',
          description:
            'The node the value comes from, or a path such as /workspace.focus.',
        },
        to: { type: 'string', description: 'A node, or node.input.' },
      },
    },
    complete: nodes,
    run: (state, args) => {
      const from = nodeOf(state, args.from);
      const src = { node: from.name, port: outOf(from, typesOf(state)) };
      const dst = inputOf(state, args.to);
      const { graph, scope } = flowOf(state);
      // An input takes one wire: a new one replaces the old.
      const edges = [
        ...graph.edges.filter(
          (edge) => edge.dst.node !== dst.node || edge.dst.port !== dst.port
        ),
        { src, dst },
      ];
      if (loops({ ...graph, edges }, scope, src.node, dst.node))
        fail(`${src.node} -> ${dst.node} is a loop.`);
      return change(state, { ...graph, edges });
    },
  },
  {
    name: 'graph.disconnect',
    aliases: ['disconnect'],
    summary: 'Remove the wire into an input, for example "disconnect total.a".',
    positional: ['to'],
    mutates: true,
    args: {
      required: ['to'],
      properties: { to: { type: 'string', description: 'node.input.' } },
    },
    run: (state, args) => {
      const { graph } = flowOf(state);
      const edges = graph.edges.filter(
        (edge) => `${edge.dst.node}.${edge.dst.port}` !== args.to
      );
      if (edges.length === graph.edges.length)
        fail(`Nothing is wired into ${args.to}.`);
      return change(state, { ...graph, edges });
    },
  },
  {
    name: 'graph.select',
    aliases: ['select-node'],
    summary: 'Select a node, or nothing with "select-node --none".',
    positional: ['node'],
    mutates: true,
    args: { properties: { node, none: { type: 'boolean' } } },
    complete: nodes,
    run: (state, args) => {
      const doc = flowOf(state);
      const selected = args.none ? null : nodeOf(state, args.node).name;
      return selected === doc.selected
        ? state
        : save(state, { ...doc, selected });
    },
  },
  {
    name: 'graph.set',
    aliases: ['param'],
    summary: 'Set a parameter of a node, for example "param value 42".',
    positional: ['key', 'value'],
    mutates: true,
    args: {
      required: ['key', 'value'],
      properties: {
        key: { type: 'string' },
        value: { type: 'json' },
        node,
      },
    },
    run: (state, args) => {
      const target = nodeOf(state, args.node);
      const def = typeOf(target, typesOf(state)).props.find(
        (prop) => prop.name === args.key
      );
      if (!def) fail(`A ${target.type} node has no parameter "${args.key}".`);
      const set = withProp(target, def, args.value);
      const { graph, root, scope } = flowOf(state);
      // The wires outside a subnet name its ports.
      if (
        args.key === 'portName' &&
        scope &&
        (target.type === GRAPH_INPUT || target.type === GRAPH_OUTPUT)
      ) {
        const subnet = names(scope).pop();
        const above = names(scope).slice(0, -1).join('/');
        const outer = subnetAt(root, above) ?? root;
        const was = portNameOf(target);
        const wired = (outer.edges ?? []).some((e) =>
          target.type === GRAPH_INPUT
            ? e.dst.node === subnet && e.dst.port === was
            : e.src.node === subnet
        );
        if (wired)
          fail(
            `${subnet} is wired by this port outside: disconnect it there before renaming it.`
          );
      }
      return change(state, {
        ...graph,
        nodes: graph.nodes.map((n) => (n === target ? set : n)),
      });
    },
  },
  {
    name: 'graph.refer',
    aliases: ['refer'],
    summary:
      'Take a parameter from another node, for example "refer label.prefix price".',
    positional: ['to', 'from'],
    mutates: true,
    args: {
      required: ['to', 'from'],
      properties: {
        to: { type: 'string', description: 'node.parameter.' },
        from: { type: 'string', description: 'The node the value comes from.' },
      },
    },
    // The first word is a parameter of a node, the second a node.
    complete: (arg, state) =>
      arg === 'to'
        ? flowOf(state).graph.nodes.flatMap((n) =>
            typeOf(n, typesOf(state)).props.map((prop) => ({
              value: `${n.name}.${prop.name}`,
              detail: prop.type,
            }))
          )
        : [
            ...nodes(arg, state),
            { value: '/workspace.focus', detail: 'The pane in use.' },
          ],
    run: (state, args) => {
      const [name, key, ...rest] = String(args.to).split('.');
      if (!key || rest.length) fail(`"${args.to}" is not node.parameter.`);
      const target = nodeOf(state, name);
      const def = typeOf(target, typesOf(state)).props.find(
        (p) => p.name === key
      );
      if (!def) fail(`A ${target.type} node has no parameter "${key}".`);
      const { graph, scope } = flowOf(state);
      // A path names a value kept elsewhere in the workspace.
      const outside = String(args.from).startsWith('/');
      if (outside && String(args.from).startsWith(`/${ID}/`))
        fail(`Name the node of the flow instead of ${args.from}.`);
      if (outside && valueAt(state.graph, args.from) === undefined)
        fail(`The workspace has no value at ${args.from}.`);
      const from = outside ? null : nodeOf(state, args.from).name;
      const bound = withRef(
        target,
        def,
        // Inside a subnet a neighbour is named from where the node stands,
        // so the subnet can be moved, renamed or put in another.
        from ? (scope ? `./${from}` : `${pathOf(scope)}/${from}`) : args.from
      );
      const next = {
        ...graph,
        nodes: graph.nodes.map((n) => (n === target ? bound : n)),
      };
      if (from && loops(next, scope, from, name))
        fail(`${from} -> ${name} is a loop.`);
      return change(state, next);
    },
  },
  {
    name: 'graph.move',
    aliases: ['move-node'],
    summary: 'Put a node at a place on the canvas.',
    positional: ['node', 'x', 'y'],
    mutates: true,
    args: {
      required: ['node', 'x', 'y'],
      properties: { node, x: { type: 'number' }, y: { type: 'number' } },
    },
    complete: nodes,
    run: (state, args) => {
      const target = nodeOf(state, args.node);
      if (!Number.isFinite(args.x) || !Number.isFinite(args.y))
        fail('x and y must be numbers.');
      const doc = flowOf(state);
      // Moving a node does not change what the flow computes.
      return save(state, {
        ...doc,
        graph: {
          ...doc.graph,
          nodes: doc.graph.nodes.map((n) =>
            n === target
              ? { ...n, meta: { ...n.meta, x: args.x, y: args.y } }
              : n
          ),
        },
      });
    },
  },
  {
    name: 'graph.run',
    aliases: ['run'],
    summary: 'Run the flow and print the value of each node.',
    mutates: true,
    args: { properties: {} },
    run: (state, _args, ctx) => {
      const doc = flowOf(state);
      if (doc.source)
        fail(
          'This scene runs in its owning pane, not the JavaScript flow evaluator.'
        );
      if (!doc.root.nodes.length) fail('The flow has no nodes.');
      let values: Record<string, Json>;
      // The commands the flow's command nodes gave, in the order they ran.
      const lines: string[] = [];
      // The flow runs whole, whichever level is being looked at.
      try {
        values = evaluate(
          doc.root,
          (ref) => valueAt(state.graph, ref),
          doc.types,
          (_key, type, value) => {
            if (typeId(type) === COMMAND && typeof value === 'string')
              lines.push(value);
          }
        );
      } catch (stopped) {
        return fail((stopped as Error).message);
      }
      // The values are kept first, then each command changes the workspace as
      // if typed. One that is refused refuses the run, and nothing changes.
      let next = save(state, { ...doc, values });
      for (const line of lines) {
        // Read as the workspace reads it, so a quoted or JSON line is the same.
        // A line may be several commands: each one is checked.
        for (const statement of parseScript(line).statements) {
          const parsed = bind(statement, next, ctx.registry);
          const spec = parsed.ok ? ctx.registry.get(parsed.command.name) : null;
          if (spec?.name === 'graph.run' || spec?.effect)
            fail(`A flow cannot run "${line}".`);
        }
        next = ctx.run(next, line);
      }
      return {
        state: next,
        output: [
          ...Object.entries(values).map(
            ([name, value]) => `${name} = ${JSON.stringify(value)}`
          ),
          ...lines.map((line) => `ran: ${line}`),
        ].join('\n'),
      };
    },
  },
  {
    name: 'graph.clear',
    aliases: ['clear-graph'],
    summary: 'Remove every node from the flow.',
    mutates: true,
    args: { properties: {} },
    run: (state) =>
      save(save(state, { ...flowOf(state), scope: '', selected: null }), {
        graph: { name: 'flow', nodes: [], edges: [] },
        scope: '',
        selected: null,
        values: null,
      }),
  },
  ...SUBNET_COMMANDS,
];

// Inspection may change selection or level, never the viewed scene (nor a
// similarly named JavaScript flow). Guard before commands with multi-step
// conversions have a chance to write anything.
const inspection = new Set([
  'graph.open',
  'graph.select',
  'graph.dive',
  'graph.surface',
]);
export const graphCommands: CommandSpec[] = graphCommandSpecs.map((spec) => ({
  ...spec,
  run: (state, args, ctx) => {
    if (spec.mutates && !inspection.has(spec.name) && flowOf(state).source)
      throw new WorkspaceError(
        'read_only',
        'Edit this scene in its owning pane. The graph shows the same saved scene, not a copy.'
      );
    return spec.run(state, args, ctx);
  },
}));

// What the other panes show for the selected node.
export function graphSelection(state: WorkspaceState): Selected | null {
  const doc = flowOf(state);
  const selected = doc.graph.nodes.find((n) => n.name === doc.selected);
  if (!selected) return null;
  const type = typeOf(
    { ...selected, context: selected.context ?? doc.root.context },
    doc.types
  );
  const key = doc.scope ? `${doc.scope}/${selected.name}` : selected.name;
  return {
    title: selected.name,
    type: selected.type,
    params: paramsOf(selected, type.props),
    definitions: type.props,
    // A parameter fed by another node is listed with the wired inputs.
    inputs: [
      ...type.inputs.map((name) => ({
        name,
        from: sourceOf(doc.graph, selected.name, name),
      })),
      ...refsIn(doc.graph, doc.scope)
        .filter((link) => link.dst.node === selected.name)
        .map((link) => ({ name: link.dst.port, from: link.src.node })),
    ],
    output: doc.values?.[key] ?? null,
    source: selected as unknown as Json,
    set: (key, value) => ({
      name: 'graph.set',
      args: { key, value, node: selected.name },
    }),
    // Inside a subnet, a parameter can be made a parameter of the subnet.
    ...(doc.scope && !BOUNDARY.includes(selected.type)
      ? {
          promote: (name) => ({
            name: 'graph.promote',
            args: { param: `${selected.name}.${name}` },
          }),
        }
      : {}),
  };
}

// Tax, total and label are put together as one node, "pricing". Three of the
// parameters inside it are promoted, so the subnet has a parameter window of
// its own: a tax rate with a range, and a currency and decimals side by side.
export const SUBNET_SCRIPT = [
  `insert right ${CANVAS} --name canvas`,
  'clear-graph',
  'add-node const:number --name price --x 24 --y 24',
  'param value 19.5',
  'add-node const:number --name quantity --x 24 --y 134',
  'param value 3',
  'add-node math:multiply --name subtotal --x 204 --y 64',
  'connect price subtotal.a',
  'connect quantity subtotal.b',
  'add-node math:multiply --name tax --x 384 --y 24',
  'connect subtotal tax.a',
  'add-node const:number --name rate --x 384 --y 134',
  'param value 0.2',
  'connect rate tax.b',
  'add-node math:add --name total --x 564 --y 64',
  'connect subtotal total.a',
  'connect tax total.b',
  'add-node workspace:format --name label --x 744 --y 64',
  'param prefix "$"',
  'connect total label',
  'add-node workspace:output --name result --x 924 --y 64',
  'connect label result',
  'subnet pricing --nodes tax,rate,total,label',
  'dive pricing',
  'promote rate.value --as rate --label "Tax rate" --group Tax --min 0 --max 1',
  'promote label.prefix --as currency --label Currency --group Display --row money',
  'promote label.decimals --as decimals --label Decimals --group Display --row money',
  'surface',
  'run',
  'select-node pricing',
  'split column terminal --name commands',
  'set sizes 3,1 --target /split1',
  'focus /canvas',
];

// The layout builds its flow the way a person would: one command per node
// and per wire.
export const graphLayouts: Record<string, Layout> = {
  graph: {
    summary: 'A flow that prices an order, on a canvas with a terminal.',
    script: [
      `insert right ${CANVAS} --name canvas`,
      'clear-graph',
      'add-node const:number --name price --x 24 --y 24',
      'param value 19.5',
      'add-node const:number --name quantity --x 24 --y 134',
      'param value 3',
      'add-node math:multiply --name subtotal --x 204 --y 64',
      'connect price subtotal.a',
      'connect quantity subtotal.b',
      'add-node workspace:format --name label --x 384 --y 64',
      'param prefix "$"',
      'connect subtotal label',
      'add-node workspace:output --name result --x 564 --y 64',
      'connect label result',
      'run',
      'select-node subtotal',
      'split column terminal --name commands',
      'set sizes 3,1 --target /split1',
      'focus /canvas',
    ],
  },
  control: {
    summary: 'A flow that lays out the panes it is shown in.',
    script: [
      `insert right ${CANVAS} --name canvas`,
      'clear-graph',
      'split column terminal --name commands',
      'focus /canvas',
      'add-node const:number --name share --x 24 --y 24',
      'param value 3',
      'add-node workspace:command --name resize --x 204 --y 24',
      'param line "set sizes {in},1 --target /split1"',
      'connect share resize',
      'add-node const:number --name logs --x 24 --y 134',
      'param value 1',
      'add-node workspace:command --name inspect --x 204 --y 134',
      'param line "insert right log --name notes --anchor /commands"',
      'connect logs inspect.when',
      'run',
      'select-node share',
    ],
  },
  subnet: {
    summary:
      'An order priced by a subnet, with its tax rate and currency as parameters.',
    script: SUBNET_SCRIPT,
  },
};
