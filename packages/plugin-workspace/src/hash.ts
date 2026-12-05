// Content hashes of the workspace graph, to tell what changed.
//
// Every node has a hash of its own content and of the hashes of the nodes
// inside it, so a change moves the hash of that node and of each folder above
// it, and of nothing else. A hash depends on what a graph says, not on how it
// is written down: nodes and props are taken by name and object keys in
// order. Edges are taken by where they arrive, and edges into the same port
// keep their order, because that order is the order of a container's children.
//
// These hashes are for comparing graphs here. A stored version is known by
// the id its store gives it.
import type { Edge, Graph, Node, NodeDefinition } from '@fbp/types';
import { sha256 } from '@noble/hashes/sha2';
import { bytesToHex } from '@noble/hashes/utils';

import type { Json } from './model.ts';

type Tree = Graph | Node;

const byName = <T extends { name: string }>(items: T[]) =>
  [...items].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

// Definitions are taken by what names them: context, category and name.
const identity = (d: NodeDefinition) =>
  JSON.stringify([d.context, d.category, d.name]);

const byIdentity = (definitions: NodeDefinition[]) =>
  [...definitions].sort((a, b) => {
    const [x, y] = [identity(a), identity(b)];
    return x < y ? -1 : x > y ? 1 : 0;
  });

const arrival = (edge: Edge) => JSON.stringify([edge.dst.node, edge.dst.port]);

// Array.sort is stable, so edges into one port stay in the order they have.
const byArrival = (edges: Edge[]) =>
  [...edges].sort((a, b) => {
    const [x, y] = [arrival(a), arrival(b)];
    return x < y ? -1 : x > y ? 1 : 0;
  });

function ordered(value: unknown): Json {
  if (Array.isArray(value)) return value.map(ordered);
  if (value === null || typeof value !== 'object')
    return (value ?? null) as Json;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .filter((key) => (value as Record<string, unknown>)[key] !== undefined)
      .map((key) => [key, ordered((value as Record<string, unknown>)[key])])
  );
}

const known = new WeakMap<Tree, string>();

// The hash of a graph or of one node of it. A node that is the same object
// as before is not hashed again, so only what a command changed is.
export function hashOf(tree: Tree): string {
  const before = known.get(tree);
  if (before) return before;
  const { nodes, edges, props, definitions, ...rest } = tree as Node &
    Pick<Graph, 'definitions'>;
  const content = ordered({
    ...rest,
    ...(props?.length ? { props: byName(props) } : {}),
    ...(edges?.length ? { edges: byArrival(edges) } : {}),
    ...(nodes?.length
      ? { nodes: byName(nodes).map((node) => [node.name, hashOf(node)]) }
      : {}),
    ...(definitions?.length
      ? {
          definitions: byIdentity(definitions).map(({ graph, ...own }) => [
            own,
            ...(graph ? [hashOf(graph)] : []),
          ]),
        }
      : {}),
  });
  const hash = bytesToHex(sha256(JSON.stringify(content)));
  known.set(tree, hash);
  return hash;
}

// The paths of the nodes that differ between two graphs, a folder before
// what is inside it, and `/` when the graph's own values differ. A node only
// one of them has is listed, its insides not.
export function changedPaths(before: Graph, after: Graph): string[] {
  const walk = (a: Tree, b: Tree, path: string): string[] => {
    const old = new Map((a.nodes ?? []).map((node) => [node.name, node]));
    const now = new Map((b.nodes ?? []).map((node) => [node.name, node]));
    const names = [...new Set([...old.keys(), ...now.keys()])].sort();
    return names.flatMap((name) => {
      const [x, y] = [old.get(name), now.get(name)];
      const at = `${path}/${name}`;
      if (!x || !y) return [at];
      return hashOf(x) === hashOf(y) ? [] : [at, ...walk(x, y, at)];
    });
  };
  if (hashOf(before) === hashOf(after)) return [];
  // What the graph itself holds, such as its key bindings, is at `/`.
  const own = (graph: Graph) => hashOf({ ...graph, nodes: [] });
  return [
    ...(own(before) === own(after) ? [] : ['/']),
    ...walk(before, after, ''),
  ];
}
