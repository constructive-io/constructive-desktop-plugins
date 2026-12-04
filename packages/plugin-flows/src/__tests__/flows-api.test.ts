import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Graph } from '@fbp/types';

import { createFlowsApi } from '../flows-api.ts';

const store = { id: 'store', databaseId: 'database', name: 'Store' };
const graph: Graph = { name: 'Greeting', nodes: [], edges: [] };
const pin = 'ead8f1e3-a1d3-468c-bb40-24b203ec0b65';
const flow = { id: 'source', name: graph.name, storeId: store.id, context: 'function' };

function mockCompute(definitionsCommitId: string | null, importedId: string | null) {
  const calls: { operation: string; variables: Record<string, unknown> | undefined }[] = [];
  const api = createFlowsApi({
    project: null,
    async graphql<T>(service: string, document: string, variables?: Record<string, unknown>) {
      assert.equal(service, 'compute');
      if (/\bdatabaseFunctionGraphs\s*[{(]/.test(document)) {
        assert.match(document, /\bdefinitionsCommitId\b/);
        return { databaseFunctionGraphs: { nodes: [{ ...flow, definitionsCommitId }] } } as T;
      }
      if (/\bdatabaseGraphStores\s*[{(]/.test(document))
        return { databaseGraphStores: { nodes: [] } } as T;
      if (/\bplatformFunctionDefinitions\s*[{(]/.test(document))
        return { platformFunctionDefinitions: { nodes: [] } } as T;
      if (/\bdatabaseImportGraphJson\s*\(/.test(document)) {
        calls.push({ operation: 'databaseImportGraphJson', variables });
        return { databaseImportGraphJson: { result: importedId } } as T;
      }
      assert.match(document, /\bdatabaseStartExecution\s*\(/);
      calls.push({ operation: 'databaseStartExecution', variables });
      return { databaseStartExecution: { result: 'execution' } } as T;
    },
  });
  return { api, calls };
}

test('draft runs import the edited graph with its source pin and execute the copy', async () => {
  const { api, calls } = mockCompute(pin, 'copy');
  const {
    flows: [source],
  } = await api.catalog();
  assert.equal(
    await api.run(store, source, { graph, canonical: false }, { name: 'Ana' }, 'greeting'),
    'execution',
  );
  const input = calls[0].variables?.input as Record<string, unknown>;
  assert.equal(calls[0].operation, 'databaseImportGraphJson');
  assert.equal(input.definitionsCommitId, pin);
  assert.equal(input.description, 'Desktop execution source store: store');
  assert.deepEqual(input.graphJson, graph);
  assert.deepEqual(calls[1], {
    operation: 'databaseStartExecution',
    variables: { input: { graphId: 'copy', inputPayload: { name: 'Ana' }, outputNode: 'greeting', outputPort: 'value' } },
  });
});

test('canonical runs use the original graph; unpinned drafts omit the pin', async () => {
  const { api, calls } = mockCompute(null, 'copy');
  const {
    flows: [source],
  } = await api.catalog();
  await api.run(store, source, { graph, canonical: true }, {});
  assert.deepEqual(calls[0], {
    operation: 'databaseStartExecution',
    variables: { input: { graphId: 'source', inputPayload: {} } },
  });
  await api.run(store, source, { graph, canonical: false }, {});
  assert.equal(calls[1].operation, 'databaseImportGraphJson');
  assert.equal(Object.hasOwn(calls[1].variables?.input as object, 'definitionsCommitId'), false);
});

test('a rejected draft import never starts an execution', async () => {
  const { api, calls } = mockCompute(pin, null);
  const {
    flows: [source],
  } = await api.catalog();
  await assert.rejects(api.run(store, source, { graph, canonical: false }, {}), /did not import/);
  assert.deepEqual(
    calls.map(({ operation }) => operation),
    ['databaseImportGraphJson'],
  );
});

test('a failed snapshot write without an identical readable object does not create a commit', async () => {
  const unavailable = new Error('Compute rejected the object write');
  const api = createFlowsApi({
    project: null,
    async graphql<T>(service: string, document: string) {
      assert.equal(service, 'compute');
      if (/\bdatabaseGraphRefs\s*\(/.test(document))
        return { databaseGraphRefs: { nodes: [] } } as T;
      if (/\bcreateDatabaseGraphObject\s*\(/.test(document)) throw unavailable;
      if (/\bdatabaseGraphObjects\s*\(/.test(document))
        return { databaseGraphObjects: { nodes: [] } } as T;
      assert.fail('An unreadable snapshot must not lead to another write');
    },
  });

  await assert.rejects(api.save(store, undefined, graph), (error) => error === unavailable);
});
