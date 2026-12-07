import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createPlatformApi } from '../platform-api.ts';

test('platform database names come from the api service directory', async () => {
  const calls: { service: string; document: string; variables?: Record<string, unknown> }[] = [];
  const host = {
    project: null as null,
    async graphql<T>(service: string, document: string, variables?: Record<string, unknown>): Promise<T> {
      calls.push({ service, document, variables });
      return {
        databases: {
          nodes: [{ id: 'db-1', name: 'App', suspendedAt: null }],
          pageInfo: { hasNextPage: false, endCursor: null },
        },
      } as T;
    },
  };
  const result = await createPlatformApi(host as never).databases();
  assert.equal(result.complete, true);
  assert.deepEqual(result.rows.map((row) => row.name), ['App']);
  assert.equal(calls[0].service, 'api');
  assert.match(calls[0].document, /databases/);
  assert.equal(calls[0].variables?.first, 500);
});

test('a failed platform directory surfaces to the caller', async () => {
  const host = {
    project: null as null,
    async graphql(): Promise<never> {
      throw new Error('permission denied');
    },
  };
  await assert.rejects(createPlatformApi(host as never).databases(), /permission denied/);
});

// The directory read under the operator's own login holds only databases they can see, which leaves out
// every tenant database; listSuspendedDatabases is the standing reader gated on managing standing.
test('suspended databases come from listSuspendedDatabases, which covers every tenant', async () => {
  const documents: string[] = [];
  const host = {
    project: null as null,
    async graphql<T>(_service: string, document: string): Promise<T> {
      documents.push(document);
      return {
        listSuspendedDatabases: {
          nodes: [{ id: 'tenant-db', name: 'review', suspendedAt: '2026-12-07T03:49:41Z', suspendedReason: 'admin' }],
          pageInfo: { hasNextPage: false, endCursor: null },
        },
      } as T;
    },
  };
  const result = await createPlatformApi(host as never).suspended();
  assert.deepEqual(result.rows.map((row) => [row.id, row.suspendedReason]), [['tenant-db', 'admin']]);
  assert.match(documents[0], /listSuspendedDatabases/);
});
