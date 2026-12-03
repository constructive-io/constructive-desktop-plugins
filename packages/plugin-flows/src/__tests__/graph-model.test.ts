import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Graph } from '@fbp/types';

import {
  connect,
  disconnect,
  edgeKey,
  moveNode,
  nextNodePosition,
  ports,
  readGraph,
} from '../graph-model.ts';

test('a moved node and reconnected wire round-trip without losing graph metadata', () => {
  const src = { node: 'text', port: 'value' };
  const dst = { node: 'template', port: 'message' };
  const graph = {
    name: 'greeting',
    nodes: [
      { name: 'text', type: 'const:string', meta: { description: 'Welcome' } },
      { name: 'template', type: 'string:template' },
    ],
    edges: [{ src, dst }],
  };
  const edited = disconnect(moveNode(graph, 'text', 80, 25), edgeKey(graph.edges[0]));
  assert.deepEqual(edited.edges, []);
  assert.ok(ports(edited, edited.nodes[1], 'inputs').some((port) => port.name === 'message'));
  const reloaded = readGraph(JSON.parse(JSON.stringify(connect(edited, src, dst))));
  assert.deepEqual(reloaded?.nodes[0].meta, { description: 'Welcome', x: 80, y: 25 });
  assert.deepEqual(reloaded?.edges, [{ src, dst }]);
});

test('an empty graph is readable, but dangling edits and malformed server edges are rejected', () => {
  const empty: Graph = { name: 'empty', nodes: [], edges: [] };
  assert.deepEqual(readGraph(empty), empty);
  assert.throws(
    () => connect(empty, { node: 'a', port: 'x' }, { node: 'b', port: 'y' }),
    /Both nodes must be in this flow/,
  );
  assert.equal(readGraph({ ...empty, edges: [{ src: { node: 'a' } }] }), null);
});

test('new nodes start at the origin or to the right of placed and auto-laid-out nodes', () => {
  assert.deepEqual(nextNodePosition([]), { x: 0, y: 0 });
  const nodes = [
    { name: 'moved', type: 'const:string', meta: { x: 400, y: 180 } },
    { name: 'implicit', type: 'const:string', meta: { x: Infinity } },
    { name: 'last', type: 'const:string' },
  ];
  const next = nextNodePosition(nodes);
  assert.ok(next.x > 800, 'the auto-laid-out third node ends at x=800');
  const later = nextNodePosition([...nodes, { name: 'new', type: 'const:string', meta: next }]);
  assert.ok(later.x > next.x + 224, 'consecutive additions leave room for the previous one');
});
