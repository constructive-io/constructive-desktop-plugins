import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createBillingApi, readAll } from '../billing-api.ts';
import { planLabel } from '../billing-model.ts';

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

test('customers carry the provider payment state of their own entity', async () => {
  const page = { hasNextPage: false, endCursor: null as string | null };
  const host = {
    project: null as null,
    async graphql<T>(_service: string, document: string): Promise<T> {
      return (document.includes('billingProviderStates')
        ? { billingProviderStates: { nodes: [{ entityId: 'b', providerStatus: 'past_due', pastDueSince: '2026-12-04' }], pageInfo: page } }
        : { billingCustomerOverview: { nodes: [{ entityId: 'a' }, { entityId: 'b' }], pageInfo: page } }) as T;
    },
  };
  const { rows, complete } = await createBillingApi(host as never).customers();
  assert.equal(complete, true);
  assert.equal(rows[0].payment, undefined);
  assert.equal(rows[1].payment?.pastDueSince, '2026-12-04');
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
      return { plans: { nodes: [{ id: 'p1', name: 'pro' }], pageInfo: page } } as T;
    },
  };
  const api = createBillingApi(host as never);
  const revenue = await api.revenue();
  assert.deepEqual(revenue.rows.map(planLabel), ['pro', 'gone', 'No plan']);
  assert.equal((await api.customers()).rows[0].planName, 'pro');
});
