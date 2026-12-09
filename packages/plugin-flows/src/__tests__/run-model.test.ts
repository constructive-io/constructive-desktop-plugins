import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GRAPH_INPUT, GRAPH_OUTPUT, SUBNET } from '@fbp/spec';
import type { Graph } from '@fbp/spec';
import type { FunctionDefinition } from '../flows-api.ts';
import { setNodeProperty } from '../graph-model.ts';
import { durationMs, emptyFlowInput, missingInput, outputTarget, previewFlow, runInputs, stepGraph, wireValues } from '../run-model.ts';

const graph: Graph = {
  name: 'Preview',
  context: 'function',
  nodes: [
    { name: 'input', type: GRAPH_INPUT, props: [
      { name: 'portName', type: 'string', value: 'message' },
      { name: 'value', type: 'any', value: false },
    ] },
    { name: 'first', type: GRAPH_OUTPUT },
    { name: 'second', type: GRAPH_OUTPUT },
  ],
  edges: [{ src: { node: 'input', port: 'value' }, dst: { node: 'second', port: 'value' } }],
};

test('boundary values preserve falsy data and overrides reach the chosen output', async () => {
  assert.deepEqual(runInputs(graph, '{}'), { message: false });
  assert.equal(outputTarget(graph, 'removed'), 'first');
  assert.equal(await previewFlow(graph, [], outputTarget(graph, 'second'), runInputs(graph, '{"message":0}')), 0);
  assert.throws(() => runInputs(graph, '[]'), /JSON object/);
  assert.throws(() => runInputs(graph, '{'), SyntaxError);
});

test('a preview gives JSON shaped like a literal as it was typed', async () => {
  const typed = { literal: 1 };
  const flow = setNodeProperty(graph, 'input', { name: 'value', type: 'any' }, typed);
  assert.deepEqual(runInputs(flow, '{}'), { message: typed });
  assert.deepEqual(await previewFlow(flow, [], 'second', runInputs(flow, '{}')), typed);
});

test('a preview names the step that needs the server, and checks required inputs first', async () => {
  const platform: FunctionDefinition[] = [{
    id: 'live', name: 'echo', category: 'remote', taskIdentifier: 'remote:echo',
    description: null, inputs: [{ name: 'payload', type: 'json' }],
    outputs: [{ name: 'result', type: 'json' }], props: [],
  }];
  const flow: Graph = {
    ...graph,
    nodes: [...graph.nodes, { name: 'echo', type: 'remote:echo' }],
    edges: [{ src: { node: 'echo', port: 'result' }, dst: { node: 'second', port: 'value' } }],
  };
  await assert.rejects(previewFlow(flow, platform, 'second', {}), /Graph is not ready to run:[\s\S]+payload[\s\S]+echo/);
  const ready = { ...flow, edges: [...flow.edges, {
    src: { node: 'input', port: 'value' }, dst: { node: 'echo', port: 'payload' },
  }] };
  await assert.rejects(previewFlow(ready, platform, 'second', { message: 'hello' }), /“echo” only runs on the server/);
  await assert.rejects(previewFlow({ ...graph, nodes: [], edges: [] }, [], undefined, {}), /Add a graphOutput/);
});

test('durations distinguish unfinished, completed and missing timestamps', () => {
  const start = '2026-01-01T00:00:00Z';
  assert.equal(durationMs(start, null, Date.parse(start) + 10), 10);
  assert.equal(durationMs(start, '2026-01-01T00:00:00.125Z'), 125);
  assert.equal(durationMs(null, null), null);
});

const add: FunctionDefinition = {
  id: 'add', name: 'add', category: 'math', taskIdentifier: 'math:add', description: null,
  inputs: [{ name: 'a', type: 'number' }, { name: 'b', type: 'number' }],
  outputs: [{ name: 'sum', type: 'number' }], props: [],
};
const filter: FunctionDefinition = {
  ...add, id: 'filter', name: 'filter', category: 'flow', taskIdentifier: 'flow:filter',
  inputs: [{ name: 'items', type: 'json' }, { name: 'expected', type: 'any', optional: true }],
  props: [{ name: 'expected', type: 'any' }],
};
const library = new Map([add, filter].map((fn) => [fn.taskIdentifier, fn]));
const typed = (name: string, value: unknown) => ({ name, type: 'any', value });

test('a typed value reaches its step, also in a group, and a wire replaces it', async () => {
  const inner = {
    name: 'group',
    nodes: [
      { name: 'in', type: GRAPH_INPUT, props: [typed('portName', 'x')] },
      { name: 'plus', type: 'math:add', props: [typed('a', 99), typed('b', 0)] },
      { name: 'out', type: GRAPH_OUTPUT, props: [typed('portName', 'y')] },
    ],
    edges: [
      { src: { node: 'in', port: 'value' }, dst: { node: 'plus', port: 'a' } },
      { src: { node: 'plus', port: 'sum' }, dst: { node: 'out', port: 'value' } },
    ],
  };
  const flow: Graph = {
    name: 'flow',
    nodes: [
      { ...inner, type: SUBNET, props: [typed('x', 4)] },
      { name: 'total', type: 'math:add', props: [typed('b', 3)] },
      { name: 'answer', type: GRAPH_OUTPUT },
    ],
    edges: [
      { src: { node: 'group', port: 'y' }, dst: { node: 'total', port: 'a' } },
      { src: { node: 'total', port: 'sum' }, dst: { node: 'answer', port: 'value' } },
    ],
  };
  assert.equal(await previewFlow(wireValues(flow, library), [add], 'answer', {}), 7);
});

test('a value that the step reads as a setting gets no wire', () => {
  const flow: Graph = {
    name: 'flow', edges: [],
    nodes: [{ name: 'keep', type: 'flow:filter', props: [typed('items', [1]), typed('expected', 3)] }],
  };
  assert.deepEqual(wireValues(flow, library).edges.map(({ dst }) => dst.port), ['items']);
});

test('running one step keeps only what it needs, also inside a group', async () => {
  const chain = (...names: string[]) => names.slice(1).map((name, index) => ({
    src: { node: names[index], port: 'sum' }, dst: { node: name, port: 'a' },
  }));
  const step = (name: string) => ({ name, type: 'math:add', props: [typed('a', 1), typed('b', 1)] });
  const flow: Graph = {
    name: 'flow',
    nodes: [
      step('first'),
      {
        name: 'group', type: SUBNET,
        nodes: [
          { name: 'in', type: GRAPH_INPUT, props: [typed('portName', 'x')] },
          step('second'), step('third'),
          { name: 'out', type: GRAPH_OUTPUT, props: [typed('portName', 'y')] },
        ],
        edges: [
          { src: { node: 'in', port: 'value' }, dst: { node: 'second', port: 'a' } },
          ...chain('second', 'third'),
          { src: { node: 'third', port: 'sum' }, dst: { node: 'out', port: 'value' } },
        ],
      },
      step('last'),
    ],
    edges: [
      { src: { node: 'first', port: 'sum' }, dst: { node: 'group', port: 'x' } },
      { src: { node: 'group', port: 'y' }, dst: { node: 'last', port: 'a' } },
    ],
  };
  const top = stepGraph(flow, [], 'first', 'sum');
  assert.deepEqual(top.nodes.map(({ name }) => name), ['first', 'first result']);
  const part = stepGraph(flow, ['group'], 'second', 'sum');
  assert.deepEqual(part.nodes.map(({ name }) => name), ['first', 'group', 'group result']);
  assert.deepEqual(part.nodes[1].nodes?.map(({ name }) => name), ['in', 'second', 'second result']);
  assert.equal(await previewFlow(wireValues(part, library), [add], 'group result', {}), 3);
});

test('the first required input without a value is named', () => {
  const flow = (props: ReturnType<typeof typed>[]): Graph => ({
    name: 'flow', edges: [], nodes: [{ name: 'total', type: 'math:add', props }],
  });
  assert.deepEqual(missingInput(flow([typed('a', 0)]), library), { node: 'total', port: 'b' });
  assert.equal(missingInput(flow([typed('a', 0), typed('b', 0)]), library), undefined);
});

test('a run names the empty flow input that it would wait for', () => {
  const input = (name: string) => ({ name, type: GRAPH_INPUT, props: [{ name: 'portName', type: 'string', value: name }] });
  const graph: Graph = {
    name: 'f', context: 'function',
    nodes: [input('used'), input('spare'), { name: 'out', type: GRAPH_OUTPUT }],
    edges: [{ src: { node: 'used', port: 'value' }, dst: { node: 'out', port: 'value' } }],
  };
  assert.equal(emptyFlowInput(graph, 'out', {}), 'used');
  assert.equal(emptyFlowInput(graph, 'out', { used: 0 }), undefined);
});

test('a wired value is the graphProp default, the key the server and @fbp/evaluator read', () => {
  const flow: Graph = {
    name: 'flow', edges: [],
    nodes: [{ name: 'keep', type: 'flow:filter', props: [typed('items', [1]), typed('expected', 3)] }],
  };
  const prop = wireValues(flow, library).nodes.find(({ name }) => name === 'keep items');
  assert.deepEqual(prop?.props, [{ name: 'default', type: 'any', value: [1] }]);
});
