import { interfaceOf } from '../canvas-model.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { GRAPH_INPUT, GRAPH_OUTPUT, GRAPH_PROP, SUBNET } from '@fbp/spec';
import type { Graph, Node } from '@fbp/spec';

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
  // A value typed in place of the wire keeps the input, so a run is given it.
  const typed = setNodeProperty(edited, 'template', { name: 'message', type: 'json' }, 'Hi');
  assert.ok(
    ports(typed, typed.nodes[1], 'inputs', [], [{ name: 'template', type: 'string' }]).some(
      (port) => port.name === 'message',
    ),
  );
  // The input is of the type its value was saved with.
  const saved = setNodeProperty(edited, 'template', { name: 'other', type: 'string' }, 'Hi');
  assert.deepEqual(
    ports(saved, saved.nodes[1], 'inputs', []).find((port) => port.name === 'other'),
    { name: 'other', type: 'string' },
  );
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
  };
  assert.throws(() => renameNode(graph, graph.nodes[0], ' b '), /already in use/);
  assert.throws(() => renameNode(graph, graph.nodes[0], ' '), /Enter a name/);
  const renamed = renameNode(graph, graph.nodes[0], ' greeting ');
  assert.deepEqual(renamed.edges[0], {
    src: { node: 'greeting', port: 'value' },
    dst: { node: 'b', port: 'text' },
  });
  const removed = removeNode(renamed, renamed.nodes[0]);
  assert.deepEqual(removed.nodes, [graph.nodes[1]]);
  assert.deepEqual(removed.edges, []);
});

test('renaming boundary nodes updates the graph interface without breaking internal wires', () => {
  const graph: Graph = {
    name: 'boundary',
    nodes: [
      {
        name: 'input',
        type: GRAPH_INPUT,
        props: [{ name: 'portName', type: 'string', value: 'text' }],
      },
      { name: 'property', type: GRAPH_PROP },
    ],
    edges: [
      {
        src: { node: 'input', port: 'value' },
        dst: { node: 'property', port: 'value' },
      },
    ],
  };
  const input = renameNode(graph, graph.nodes[0], 'message');
  // Nothing of the interface is stored: it is read from the boundary nodes.
  assert.deepEqual(interfaceOf(input).inputs, [{ name: 'message', type: 'any' }]);
  assert.deepEqual(input.edges, graph.edges);
  assert.equal(input.nodes[0].props?.[0].value, 'message');
  const prop = renameNode(input, input.nodes[1], 'setting');
  assert.equal(interfaceOf(prop).props[0].name, 'setting');
  assert.deepEqual(interfaceOf(removeNode(prop, prop.nodes[0])).inputs, []);
});

test('a typed value shaped like a reference or a literal is saved as a literal', () => {
  const graph: Graph = { name: 'test', nodes: [{ name: 'a', type: 'example' }], edges: [] };
  const set = setNodeProperty(graph, 'a', { name: 'body', type: 'json' }, { literal: 1 });
  assert.deepEqual(set.nodes[0].props, [{ name: 'body', type: 'json', value: { literal: { literal: 1 } } }]);
  const ref = setNodeProperty(set, 'a', { name: 'body', type: 'json' }, { ref: '/x' });
  assert.deepEqual(ref.nodes[0].props, [{ name: 'body', type: 'json', value: { literal: { ref: '/x' } } }]);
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
  const subnet: Node = { name: 'subnet', type: SUBNET, nodes: [child], edges: [] };
  const flow: Graph = { name: 'parent', nodes: [subnet], edges: [] };
  assert.deepEqual(readGraph(flow), flow);
  assert.equal(readGraph({ ...flow, nodes: [{ ...subnet, nodes: [{ ...child, props: {} }] }] }), null);
  assert.equal(readGraph({ ...flow, nodes: [{ ...subnet, edges: [null] }] }), null);
  assert.equal(
    readGraph({ ...flow, nodes: [{ ...subnet, nodes: [{ ...child, props: [{ name: 'value', type: 1 }] }] }] }),
    null,
  );
});

test('adding a boundary does not reuse an authored name in a gap between node IDs', () => {
  const graph: Graph = {
    name: 'flow',
    nodes: [
      { name: 'graphInput1', type: GRAPH_INPUT },
      { name: 'graphInput3', type: GRAPH_INPUT },
    ],
    edges: [],
  };
  assert.equal(nextName(graph, GRAPH_INPUT), 'graphInput2');
  const renamed = renameNode(graph, graph.nodes[0], 'graphInput2');
  assert.equal(nextName(renamed, GRAPH_INPUT), 'graphInput4');
  assert.equal(nextName(renamed, GRAPH_OUTPUT), 'graphOutput1');
});

test('a group input keeps that it is optional or takes many', () => {
  const nodes: Node[] = [
    { name: 'a', type: GRAPH_INPUT, props: [{ name: 'optional', value: true }] },
    { name: 'b', type: GRAPH_INPUT, props: [{ name: 'multi', value: true }] },
    { name: 'c', type: GRAPH_INPUT },
  ];
  assert.deepEqual(interfaceOf({ nodes }).inputs, [
    { name: 'a', type: 'any', optional: true },
    { name: 'b', type: 'any', multi: true },
    { name: 'c', type: 'any' },
  ]);
});
