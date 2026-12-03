import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Graph } from '@fbp/types';
import type { FunctionDefinition } from '../flows-api.ts';
import { durationMs, outputTarget, previewFlow, runInputs } from '../run-model.ts';

const graph: Graph = {
  name: 'Preview',
  context: 'function',
  nodes: [
    { name: 'input', type: 'graphInput', props: [
      { name: 'portName', type: 'string', value: 'message' },
      { name: 'value', type: 'any', value: false },
    ] },
    { name: 'first', type: 'graphOutput' },
    { name: 'second', type: 'graphOutput' },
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

test('a platform stand-in returns the payload and required inputs are checked before evaluation', async () => {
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
  assert.equal(await previewFlow(ready, platform, 'second', { message: 'hello' }), 'hello');
  await assert.rejects(previewFlow({ ...graph, nodes: [], edges: [] }, [], undefined, {}), /Add a graphOutput/);
});

test('durations distinguish unfinished, completed and missing timestamps', () => {
  const start = '2026-01-01T00:00:00Z';
  assert.equal(durationMs(start, null, Date.parse(start) + 10), 10);
  assert.equal(durationMs(start, '2026-01-01T00:00:00.125Z'), 125);
  assert.equal(durationMs(null, null), null);
});
