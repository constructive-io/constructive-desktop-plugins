import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createBillingApi } from '../billing-api.ts';
import { planLabel } from '../billing-model.ts';
import { readAll } from '../pagination.ts';

test('readAll follows cursors to the end and drops null rows', async () => {
  const seen: (string | undefined)[] = [];
  const result = await readAll<number>(async (after) => {
    seen.push(after);
    return after === undefined
      ? { nodes: [1, null, 2], pageInfo: { hasNextPage: true, endCursor: 'c1' } }
      : { nodes: [3], pageInfo: { hasNextPage: false, endCursor: 'c2' } };
  });
  assert.deepEqual(seen, [undefined, 'c1']);
  assert.deepEqual(result, { rows: [1, 2, 3], complete: true });
});

test('readAll reports a partial read when the page budget runs out', async () => {
  const result = await readAll<number>(
    async () => ({ nodes: [1], pageInfo: { hasNextPage: true, endCursor: 'more' } }),
    2,
  );
  assert.deepEqual(result, { rows: [1, 1], complete: false });
});

test('every request goes to the usage service through the generated SDK, and failures surface', async () => {
  const calls: { service: string; document: string; variables?: Record<string, unknown> }[] = [];
  const host = {
    project: null as null,
    async graphql<T>(service: string, document: string, variables?: Record<string, unknown>): Promise<T> {
      calls.push({ service, document, variables });
      if (document.includes('billingCustomerOverview')) throw new Error('permission denied');
      return {
        billingRevenueSummary: {
          nodes: [{ planId: 'p', lifecycle: 'active', currency: 'usd', customers: '2', paying: '1', mrrMinor: '500' }],
          pageInfo: { hasNextPage: false, endCursor: null },
        },
      } as T;
    },
  };
  const api = createBillingApi(host as never);
  const revenue = await api.revenue();
  assert.equal(revenue.rows[0].mrrMinor, '500');
  assert.equal(revenue.complete, true);
  assert.equal(calls[0].service, 'usage');
  assert.match(calls[0].document, /billingRevenueSummary/);
  assert.equal(calls[0].variables?.first, 500);
  await assert.rejects(api.customers(), /permission denied/);
});

test('trend, health and usage sync all read the usage service', async () => {
  const services: string[] = [];
  const host = {
    project: null as null,
    async graphql<T>(service: string, document: string): Promise<T> {
      services.push(service);
      if (document.includes('billingRevenueTrend')) {
        return { billingRevenueTrend: { nodes: [{ month: '2026-12', amountMinor: '100', currency: 'usd' }], pageInfo: { hasNextPage: false, endCursor: null } } } as T;
      }
      if (document.includes('billingHealths')) {
        return { billingHealths: { nodes: [{ id: 'h', databaseId: 'd', ready: false, nextStep: 'fix it' }], pageInfo: { hasNextPage: false, endCursor: null } } } as T;
      }
      if (document.includes('billingUsageSyncStatus')) {
        return { billingUsageSyncStatus: { pending: '2', reported: '10', lastRunAt: '2026-12-04' } } as T;
      }
      if (document.includes('billingPaymentsAfterEnd')) {
        return { billingPaymentsAfterEnd: { nodes: [{ entityId: 'e', amountPaid: '500', currency: 'usd' }], pageInfo: { hasNextPage: false, endCursor: null } } } as T;
      }
      throw new Error(`unexpected document: ${document}`);
    },
  };
  const api = createBillingApi(host as never);
  assert.equal((await api.trend()).rows[0].amountMinor, '100');
  assert.equal((await api.health()).rows[0].ready, false);
  assert.equal((await api.usageSync())?.pending, '2');
  assert.equal((await api.paymentsAfterEnd()).rows[0].amountPaid, '500');
  assert.deepEqual(services, ['usage', 'usage', 'usage', 'usage']);
});

test('usage asks for the task and model dimensions the breakdowns read', async () => {
  const documents: string[] = [];
  const empty = { nodes: [] as unknown[], pageInfo: { hasNextPage: false, endCursor: null as string | null } };
  const host = {
    project: null as null,
    async graphql<T>(_service: string, document: string): Promise<T> {
      documents.push(document);
      if (document.includes('platformComputeUsageSummaries')) return { platformComputeUsageSummaries: empty } as T;
      if (document.includes('platformInferenceUsageSummaries')) return { platformInferenceUsageSummaries: empty } as T;
      if (document.includes('platformStorageUsageSummaries')) return { platformStorageUsageSummaries: empty } as T;
      if (document.includes('storageUsageSummaries')) return { storageUsageSummaries: empty } as T;
      if (document.includes('ledgers')) return { ledgers: empty } as T;
      throw new Error(`unexpected document: ${document}`);
    },
  };
  await createBillingApi(host as never).usage(30);
  assert.ok(documents.some((document) => document.includes('taskIdentifier')));
  assert.ok(documents.some((document) => document.includes('model')));
});

// A tenant database's files are snapshotted in the log at their own (database) scope, never in the
// platform's, so the platform rollup alone reports every tenant's storage as zero.
test('usage storage reads both the platform rollup and the per-database rollup', async () => {
  const page = { hasNextPage: false, endCursor: null as string | null };
  const empty = { nodes: [] as unknown[], pageInfo: page };
  const host = {
    project: null as null,
    async graphql<T>(_service: string, document: string): Promise<T> {
      if (document.includes('platformStorageUsageSummaries')) {
        return { platformStorageUsageSummaries: { nodes: [{ databaseId: 'platform', date: '2026-12-04', peakBytes: '10' }], pageInfo: page } } as T;
      }
      if (document.includes('storageUsageSummaries')) {
        return { storageUsageSummaries: { nodes: [{ databaseId: 'tenant', date: '2026-12-04', peakBytes: '4194304' }], pageInfo: page } } as T;
      }
      const field = ['platformComputeUsageSummaries', 'platformInferenceUsageSummaries', 'ledgers'].find((name) => document.includes(name));
      if (!field) throw new Error(`unexpected document: ${document}`);
      return { [field]: empty } as T;
    },
  };
  const { rows, complete } = await createBillingApi(host as never).usage(30);
  assert.equal(complete, true);
  assert.deepEqual(rows.storage.map((row) => [row.databaseId, row.peakBytes]), [['platform', '10'], ['tenant', '4194304']]);
});

test('usage reads transfer from the transfer_mb ledger, not the transfer usage summaries', async () => {
  const documents: { document: string; variables?: Record<string, unknown> }[] = [];
  const empty = { nodes: [] as unknown[], pageInfo: { hasNextPage: false, endCursor: null as string | null } };
  const host = {
    project: null as null,
    async graphql<T>(_service: string, document: string, variables?: Record<string, unknown>): Promise<T> {
      documents.push({ document, variables });
      const field = ['platformComputeUsageSummaries', 'platformInferenceUsageSummaries', 'platformStorageUsageSummaries', 'storageUsageSummaries', 'ledgers']
        .find((name) => document.includes(name));
      if (!field) throw new Error(`unexpected document: ${document}`);
      return { [field]: empty } as T;
    },
  };
  await createBillingApi(host as never).usage(30);
  assert.ok(!documents.some(({ document }) => document.includes('TransferUsageSummar')));
  const ledger = documents.find(({ document }) => document.includes('ledgers'));
  assert.match(JSON.stringify(ledger?.variables), /transfer_mb/);
});

test('customers carry the provider payment state of their own entity', async () => {
  const page = { hasNextPage: false, endCursor: null as string | null };
  const host = {
    project: null as null,
    async graphql<T>(_service: string, document: string): Promise<T> {
      return (document.includes('billingProviderStates')
        ? { billingProviderStates: { nodes: [{ entityId: 'b', providerStatus: 'past_due', pastDueSince: '2026-12-04' }], pageInfo: page } }
        : document.includes('billingSubscriptions')
          ? { billingSubscriptions: { nodes: [
              { entityId: 'a', status: 'canceled', cancelAt: '2026-11-01T00:00:00Z' },
              { entityId: 'a', status: 'active', cancelAt: '2027-01-04T00:00:00Z' },
            ], pageInfo: page } }
          : { billingCustomerOverview: { nodes: [{ entityId: 'a' }, { entityId: 'b' }], pageInfo: page } }) as T;
    },
  };
  const { rows, complete } = await createBillingApi(host as never).customers();
  assert.equal(complete, true);
  assert.equal(rows[0].payment, undefined);
  assert.equal(rows[1].payment?.pastDueSince, '2026-12-04');
  // Only a live subscription's end counts; an already-canceled one is history.
  assert.equal(rows[0].cancelAt, '2027-01-04T00:00:00Z');
  assert.equal(rows[1].cancelAt, null);
});

test('revenue and customer rows carry the plan name from the plan catalog', async () => {
  const page = { hasNextPage: false, endCursor: null as string | null };
  const host = {
    project: null as null,
    async graphql<T>(_service: string, document: string): Promise<T> {
      if (document.includes('billingRevenueSummary')) {
        return { billingRevenueSummary: { nodes: [{ planId: 'p1' }, { planId: 'gone' }, { planId: null }], pageInfo: page } } as T;
      }
      if (document.includes('billingCustomerOverview')) {
        return { billingCustomerOverview: { nodes: [{ entityId: 'a', planId: 'p1' }], pageInfo: page } } as T;
      }
      if (document.includes('billingProviderStates')) return { billingProviderStates: { nodes: [], pageInfo: page } } as T;
      if (document.includes('billingSubscriptions')) return { billingSubscriptions: { nodes: [], pageInfo: page } } as T;
      return { plans: { nodes: [{ id: 'p1', name: 'pro' }], pageInfo: page } } as T;
    },
  };
  const api = createBillingApi(host as never);
  const revenue = await api.revenue();
  assert.deepEqual(revenue.rows.map(planLabel), ['pro', 'gone', 'No plan']);
  assert.equal((await api.customers()).rows[0].planName, 'pro');
});
