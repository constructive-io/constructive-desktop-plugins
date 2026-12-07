import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  databaseLabel, formatBytes, formatMoney, lifecycleMix, paymentReason, revenueOverview, revenueTrend, reviewDetail, riskSummary, scheduledChange, shortId, transferMegabytes, upcomingCancellations,
  topModels, topTasks, usageByDatabase, usageTotals, windowStart,
} from '../billing-model.ts';

test('customers are counted once, MRR is kept per currency and stays exact past 2^53', () => {
  const overview = revenueOverview([
    { currency: 'usd', customers: '2', paying: '1', mrrMinor: '9007199254740993' },
    { currency: 'USD', customers: '3', paying: '3', mrrMinor: '7' },
    { currency: 'eur', customers: '1', paying: '0', mrrMinor: null },
    { currency: null, customers: '1', paying: '0', mrrMinor: '0' },
  ]);
  assert.deepEqual(overview, {
    customers: 7n,
    paying: 4n,
    mrr: [
      { currency: 'eur', mrrMinor: 0n },
      { currency: 'usd', mrrMinor: 9007199254741000n },
    ],
  });
});

test('a past-due account says since when and when grace ends', () => {
  assert.equal(paymentReason(undefined), null);
  assert.equal(paymentReason({ providerStatus: 'active' }), null);
  assert.equal(
    paymentReason({ pastDueSince: '2026-12-04T09:58:42+00:00', graceDeadlineAt: '2026-12-11T09:58:42+00:00' }),
    'Payment past due since 2026-12-04, grace ends 2026-12-11',
  );
});

test('money is formatted from minor units', () => {
  assert.equal(formatMoney(123456n, 'usd'), '1,234.56 USD');
  assert.equal(formatMoney(-5n, 'usd'), '-0.05 USD');
  assert.equal(formatMoney(1500n, 'jpy'), '1,500 JPY');
  assert.equal(formatMoney(12345n, 'kwd'), '12.345 KWD');
  assert.equal(formatMoney(150000n, 'huf'), '1,500.00 HUF');
});

test('bytes are formatted in binary units', () => {
  assert.equal(formatBytes(512n), '512 B');
  assert.equal(formatBytes(1536n), '1.5 KB');
});

test('usage rolls daily rows up per database; storage peak adds buckets within a day and takes the largest day', () => {
  const lines = usageByDatabase({
    compute: [
      { databaseId: 'a', totalCalls: '2', failed: '1', totalDurationMs: '1500' },
      { databaseId: 'a', totalCalls: '3', failed: '0', totalDurationMs: '500' },
      { databaseId: 'b', totalCalls: '9', failed: '0', totalDurationMs: '10' },
    ],
    inference: [{ databaseId: 'a', requestCount: '4', totalTokens: '100' }],
    storage: [
      { databaseId: 'a', date: '2026-01-01', peakBytes: '10' },
      { databaseId: 'a', date: '2026-01-02', peakBytes: '7' },
      { databaseId: 'a', date: '2026-01-02', peakBytes: '6' },
    ],
  });
  assert.deepEqual(lines.map((line) => line.databaseId), ['b', 'a']);
  const a = lines[1];
  assert.equal(a.computeCalls, 5n);
  assert.equal(a.computeFailed, 1n);
  assert.equal(a.computeMs, 2000n);
  assert.equal(a.inferenceTokens, 100n);
  assert.equal(a.storagePeakBytes, 13n);
});

test('the window starts days-1 before today, in UTC', () => {
  assert.equal(windowStart(30, new Date('2026-03-02T23:59:00Z')), '2026-02-01');
  assert.equal(windowStart(1, new Date('2026-03-02T00:00:00Z')), '2026-03-02');
});

test('revenue history keeps one series per currency, sums months, and takes the newest months', () => {
  const rows = [
    { month: '2026-01', currency: 'usd', amountMinor: '10' },
    { month: '2026-02', currency: 'USD', amountMinor: '5' },
    { month: '2026-02', currency: 'usd', amountMinor: '7' },
    { month: '2026-02', currency: 'eur', amountMinor: '3' },
    { month: null, currency: 'usd', amountMinor: '99' },
    { month: '2026-02', currency: null, amountMinor: '99' },
  ];
  assert.deepEqual(revenueTrend(rows), [
    { currency: 'eur', points: [{ month: '2026-02', amountMinor: 3n }] },
    { currency: 'usd', points: [{ month: '2026-01', amountMinor: 10n }, { month: '2026-02', amountMinor: 12n }] },
  ]);
  assert.deepEqual(revenueTrend(rows, 1), [
    { currency: 'eur', points: [{ month: '2026-02', amountMinor: 3n }] },
    { currency: 'usd', points: [{ month: '2026-02', amountMinor: 12n }] },
  ]);
});

test('lifecycle mix counts each customer once and keeps unknown lifecycles visible', () => {
  assert.deepEqual(
    lifecycleMix([{ lifecycle: 'active' }, { lifecycle: 'Active' }, { lifecycle: 'grace' }, { lifecycle: null }]),
    [
      { lifecycle: 'active', count: 2 },
      { lifecycle: 'grace', count: 1 },
      { lifecycle: 'unknown', count: 1 },
    ],
  );
});

test('at-risk counts each customer once across past due, grace, suspension and review', () => {
  assert.deepEqual(
    riskSummary([
      { lifecycle: 'active', payment: { pastDueSince: '2026-12-01' } },
      { lifecycle: 'grace' },
      { lifecycle: 'suspended', reviewReason: 'provider_mismatch' },
      { lifecycle: 'active' },
    ]),
    { atRisk: 3, pastDue: 1, grace: 1, suspended: 1, review: 1 },
  );
});

test('usage totals add every metric; each database keeps its own storage peak', () => {
  const lines = [
    {
      databaseId: 'a', computeCalls: 5n, computeFailed: 1n, computeMs: 2000n, inferenceRequests: 4n,
      inferenceTokens: 100n, storagePeakBytes: 13n,
    },
    {
      databaseId: 'b', computeCalls: 9n, computeFailed: 0n, computeMs: 10n, inferenceRequests: 0n,
      inferenceTokens: 0n, storagePeakBytes: 7n,
    },
  ];
  assert.deepEqual(usageTotals(lines), {
    computeCalls: 14n, computeFailed: 1n, computeMs: 2010n, inferenceRequests: 4n, inferenceTokens: 100n,
    storagePeakBytes: 20n,
  });
});

test('top tasks and models roll up their rows and sort by the busiest', () => {
  assert.deepEqual(
    topTasks([
      { taskIdentifier: 'a-task', totalCalls: '2', failed: '1' },
      { taskIdentifier: 'a-task', totalCalls: '3', failed: '0' },
      { taskIdentifier: 'b-task', totalCalls: '9', failed: '0' },
    ]),
    [
      { taskIdentifier: 'b-task', calls: 9n, failed: 0n },
      { taskIdentifier: 'a-task', calls: 5n, failed: 1n },
    ],
  );
  assert.deepEqual(
    topModels([
      { model: 'model-x', requestCount: '4', totalTokens: '100' },
      { model: 'model-y', requestCount: '1', totalTokens: '500' },
    ]),
    [
      { model: 'model-y', requests: 1n, tokens: 500n },
      { model: 'model-x', requests: 4n, tokens: 100n },
    ],
  );
});

test('a database is shown by name when the platform directory knows it', () => {
  const names = new Map([['db-1', 'App database']]);
  assert.equal(databaseLabel('db-1', names), 'App database');
  assert.equal(databaseLabel('db-2', names), 'db-2');
  assert.equal(databaseLabel('', names), 'Platform');
});

// Each review reason has a different cause and fix; one generic sentence sent the operator to the
// provider for a customer whose own usage was over the plan they are moving to.
test('the review detail names each reason the database recorded, most common first', () => {
  assert.equal(
    reviewDetail([
      { reviewReason: 'over_target_limits' },
      { reviewReason: 'unknown_price' },
      { reviewReason: 'over_target_limits' },
      { reviewReason: null },
    ]),
    "2 over the limits of their scheduled plan · 1 on a price no plan offers",
  );
  assert.equal(reviewDetail([{ reviewReason: 'something_new' }]), '1 something_new');
});

// Static egress is metered on the transfer_mb meter (whole MiB, one ledger row per charge), not in a
// usage log: the transfer log has no producer, so it always read zero.
test('transfer is the transfer_mb usage charged in the ledger, in megabytes', () => {
  assert.equal(
    transferMegabytes([
      { meterSlug: 'transfer_mb', ledgerClass: 'usage', entryType: 'increment', delta: '3' },
      { meterSlug: 'transfer_mb', ledgerClass: 'usage', entryType: 'increment', delta: '2' },
      // record_usage writes credit coverage on the same meter as a negative usage row; it is not less egress.
      { meterSlug: 'transfer_mb', ledgerClass: 'usage', entryType: 'credits_consumed', delta: '-2' },
      { meterSlug: 'transfer_mb', ledgerClass: 'refused', entryType: 'quota_exceeded', delta: '0' },
      { meterSlug: 'compute_seconds', ledgerClass: 'usage', entryType: 'increment', delta: '40' },
    ]),
    5n,
  );
});

// A subscription set to end at period end is a customer about to leave; billingCustomerOverview has no
// column for it, so the row showed an ordinary active customer.
test('the scheduled change shows a pending cancellation as well as a scheduled plan change', () => {
  assert.equal(scheduledChange({ cancelAt: '2027-01-04T19:25:52+00:00' }), 'cancels on 2027-01-04');
  assert.equal(scheduledChange({ scheduledState: 'scheduled', scheduledEffectiveAt: '2027-01-04T00:00:00Z' }), 'scheduled on 2027-01-04');
  assert.equal(
    scheduledChange({ scheduledState: 'scheduled', scheduledEffectiveAt: '2027-01-04T00:00:00Z', cancelAt: '2027-02-04T00:00:00Z' }),
    'scheduled on 2027-01-04 · cancels on 2027-02-04',
  );
  assert.equal(scheduledChange({}), '—');
});

test('upcoming cancellations count the customers leaving and name the first date', () => {
  assert.deepEqual(
    upcomingCancellations([{ cancelAt: '2027-02-04T00:00:00Z' }, { cancelAt: null }, { cancelAt: '2027-01-04T19:25:52+00:00' }]),
    { count: 2, first: '2027-01-04' },
  );
  assert.deepEqual(upcomingCancellations([{}]), { count: 0, first: null });
});

// In the default panel width a full UUID wraps onto four lines; the row keeps one line and the full id
// stays in the tooltip and the search.
test('a long id is shortened to its first 8 characters; names and short values are kept', () => {
  assert.equal(shortId('01a24284-e42d-700c-bb13-96143fc37f12'), '01a24284…');
  assert.equal(shortId('constructive'), 'constructive');
  assert.equal(shortId('cus_VkXBzyWNUxD03C'), 'cus_VkXBzyWNUxD03C');
});
