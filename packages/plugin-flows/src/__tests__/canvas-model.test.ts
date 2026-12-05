import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GRAPH_INPUT } from '@fbp/spec';
import type { Graph } from '@fbp/spec';

import {
  collapseSelection,
  copySelection,
  graphAtPath,
  layoutGraph,
  moveSelection,
  pasteSelection,
  replaceAtPath,
  interfaceOf,
} from '../canvas-model.ts';
import { renameNode } from '../graph-model.ts';

const graph: Graph = {
  name: 'Example',
  nodes: ['a', 'b', 'c'].map((name) => ({ name, type: 'const:string' })),
  edges: [
    { src: { node: 'a', port: 'out' }, dst: { node: 'b', port: 'in' } },
    { src: { node: 'b', port: 'out' }, dst: { node: 'c', port: 'in' } },
  ],
};

test('clipboard copies internal edges only and remaps both ends to the new nodes', () => {
  const pasted = pasteSelection(
    graph,
    copySelection(graph, new Set(['a', 'b'])),
  );
  assert.deepEqual([...pasted.selected], ['string1', 'string2']);
  assert.deepEqual(pasted.graph.edges[2], {
    src: { node: 'string1', port: 'out' },
    dst: { node: 'string2', port: 'in' },
  });
  assert.equal(pasted.graph.edges.length, 3);
  assert.equal(
    pasteSelection(graph, copySelection(graph, new Set())).graph.nodes.length,
    3,
  );
});

test('layout places dependencies left to right and a group move preserves offsets', () => {
  const laid = layoutGraph(graph, new Map());
  assert.ok(laid.nodes[0].meta.x < laid.nodes[1].meta.x);
  assert.ok(laid.nodes[1].meta.x < laid.nodes[2].meta.x);
  const moved = moveSelection(laid, new Set(['a', 'b']), 40, -20);
  assert.deepEqual(
    moved.nodes.map((node) => node.meta),
    [
      { x: 80, y: 20 },
      { x: 380, y: 20 },
      { x: 640, y: 40 },
    ],
  );
  assert.deepEqual(
    layoutGraph({ name: 'empty', nodes: [], edges: [] }, new Map()).nodes,
    [],
  );
  assert.equal(
    layoutGraph({
      ...graph,
      edges: [
        ...graph.edges,
        { src: { node: 'c', port: 'out' }, dst: { node: 'a', port: 'in' } },
      ],
    }, new Map()).nodes.length,
    3,
  );
});

test('collapse preserves crossing wires and changing an inner boundary rewires the parent', () => {
  assert.equal(collapseSelection(graph, new Set(), new Map()), null);
  const subnet = collapseSelection(graph, new Set(['b']), new Map());
  assert.deepEqual(subnet.graph.edges, [
    {
      src: { node: 'a', port: 'out' },
      dst: { node: 'subnet1', port: 'input1' },
    },
    {
      src: { node: 'subnet1', port: 'output1' },
      dst: { node: 'c', port: 'in' },
    },
  ]);
  const child = graphAtPath(subnet.graph, [subnet.name]);
  assert.equal(child.edges.length, 2);
  const input = child.nodes.find((node) => node.type === GRAPH_INPUT);
  const renamed = replaceAtPath(
    subnet.graph,
    [subnet.name],
    renameNode(child, input, 'renamed'),
  );
  assert.equal(renamed.edges[0].dst.port, 'renamed');
  assert.equal(interfaceOf(graphAtPath(renamed, [subnet.name])).inputs[0].name, 'renamed');
});
