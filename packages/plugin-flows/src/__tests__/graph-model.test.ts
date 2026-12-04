import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Graph, Node } from '@fbp/types';

import {
  connect,
  disconnect,
  edgeKey,
  moveNode,
  nextName,
  nextNodePosition,
  ports,
  readGraph,
  removeNode,
  renameNode,
  setNodeProperty,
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
  assert.deepEqual(reloaded?.nodes[0].meta, {
    description: 'Welcome',
    x: 80,
    y: 25,
  });
  assert.deepEqual(reloaded?.edges, [{ src, dst }]);
});

test('renaming preserves wires and groups; deletion removes only dependent references', () => {
  const graph: Graph = {
    name: 'example',
    nodes: [
      { name: 'a', type: 'const:string' },
      { name: 'b', type: 'template' },
    ],
    edges: [{ src: { node: 'a', port: 'value' }, dst: { node: 'b', port: 'text' } }],
    groups: [{ name: 'both', nodes: ['a', 'b'] }],
  };
  assert.throws(() => renameNode(graph, graph.nodes[0], ' b '), /already in use/);
  assert.throws(() => renameNode(graph, graph.nodes[0], ' '), /Enter a name/);
  const renamed = renameNode(graph, graph.nodes[0], ' greeting ');
  assert.deepEqual(renamed.edges[0], {
    src: { node: 'greeting', port: 'value' },
    dst: { node: 'b', port: 'text' },
  });
  assert.deepEqual(renamed.groups?.[0].nodes, ['greeting', 'b']);
  const removed = removeNode(renamed, renamed.nodes[0]);
  assert.deepEqual(removed.nodes, [graph.nodes[1]]);
  assert.deepEqual(removed.edges, []);
  assert.deepEqual(removed.groups?.[0].nodes, ['b']);
});

test('renaming boundary nodes updates the graph interface without breaking internal wires', () => {
  const graph: Graph = {
    name: 'boundary',
    inputs: [{ name: 'text', type: 'string', description: 'External message' }],
    nodes: [
      {
        name: 'input',
        type: 'graphInput',
        props: [{ name: 'portName', type: 'string', value: 'text' }],
      },
      { name: 'property', type: 'graphProp' },
    ],
    edges: [
      {
        src: { node: 'input', port: 'value' },
        dst: { node: 'property', port: 'value' },
      },
    ],
  };
  const input = renameNode(graph, graph.nodes[0], 'message');
  assert.deepEqual(input.inputs, [
    { name: 'message', type: 'string', description: 'External message' },
  ]);
  assert.deepEqual(input.edges, graph.edges);
  assert.equal(input.nodes[0].props?.[0].value, 'message');
  const prop = renameNode(input, input.nodes[1], 'setting');
  assert.equal(prop.props?.[0].name, 'setting');
  assert.deepEqual(removeNode(prop, prop.nodes[0]).inputs, []);
});

test('property edits add undeclared values and preserve typed false, zero and empty strings', () => {
  const graph: Graph = {
    name: 'test',
    nodes: [{ name: 'a', type: 'example' }],
    edges: [],
  };
  const flag = setNodeProperty(graph, 'a', { name: 'flag', type: 'boolean' }, false);
  const count = setNodeProperty(flag, 'a', { name: 'count', type: 'number' }, 0);
  const text = setNodeProperty(count, 'a', { name: 'text', type: 'string' }, '');
  assert.deepEqual(text.nodes[0].props, [
    { name: 'flag', type: 'boolean', value: false },
    { name: 'count', type: 'number', value: 0 },
    { name: 'text', type: 'string', value: '' },
  ]);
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
  const below = nextNodePosition([nodes[0], { name: 'taken', type: 'const:string', meta: { x: 688, y: 180 } }], 'moved');
  assert.deepEqual(below, { x: 688, y: 360 }, 'a taken place moves the new node down');
});

test('a nested flow loads only when the canvas can read its nodes and wires', () => {
  const child = { name: 'text', type: 'const:string', props: [{ name: 'value', type: 'string', value: 'hello' }] };
  const subnet: Node = { name: 'subnet', type: 'subnet', nodes: [child], edges: [] };
  const flow: Graph = { name: 'parent', nodes: [subnet], edges: [] };
  assert.deepEqual(readGraph(flow), flow);
  assert.equal(readGraph({ ...flow, nodes: [{ ...subnet, nodes: [{ ...child, props: {} }] }] }), null);
  assert.equal(readGraph({ ...flow, nodes: [{ ...subnet, edges: [null] }] }), null);
});

test('adding a boundary does not reuse an authored name in a gap between node IDs', () => {
  const graph: Graph = {
    name: 'flow',
    nodes: [
      { name: 'graphInput1', type: 'graphInput' },
      { name: 'graphInput3', type: 'graphInput' },
    ],
    edges: [],
  };
  assert.equal(nextName(graph, 'graphInput'), 'graphInput2');
  const renamed = renameNode(graph, graph.nodes[0], 'graphInput2');
  assert.equal(nextName(renamed, 'graphInput'), 'graphInput4');
  assert.equal(nextName(renamed, 'graphOutput'), 'graphOutput1');
});
