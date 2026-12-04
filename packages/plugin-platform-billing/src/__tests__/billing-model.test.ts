import assert from 'node:assert/strict';
import { test } from 'node:test';

import { formatBytes, formatMoney, revenueTotals, usageByDatabase, windowStart } from '../billing-model.ts';

test('revenue totals are kept per currency and stay exact past 2^53', () => {
  const totals = revenueTotals([
    { currency: 'usd', customers: '2', paying: '1', mrrMinor: '9007199254740993' },
    { currency: 'USD', customers: '3', paying: '3', mrrMinor: '7' },
    { currency: 'eur', customers: '1', paying: '0', mrrMinor: null },
  ]);
  assert.deepEqual(totals, [
    { currency: 'eur', customers: 1n, paying: 0n, mrrMinor: 0n },
    { currency: 'usd', customers: 5n, paying: 4n, mrrMinor: 9007199254741000n },
  ]);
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
      { databaseId: 'a', date: '2026-01-01', peakBytes: '10', bytesUploaded: '1', bytesDownloaded: '2' },
      { databaseId: 'a', date: '2026-01-02', peakBytes: '7', bytesUploaded: '3', bytesDownloaded: '0' },
      { databaseId: 'a', date: '2026-01-02', peakBytes: '6', bytesUploaded: '0', bytesDownloaded: '0' },
    ],
    transfer: [{ databaseId: 'c', totalRequests: '1', totalBytes: '8' }],
  });
  assert.deepEqual(lines.map((line) => line.databaseId), ['b', 'a', 'c']);
  const a = lines[1];
  assert.equal(a.computeCalls, 5n);
  assert.equal(a.computeFailed, 1n);
  assert.equal(a.computeMs, 2000n);
  assert.equal(a.inferenceTokens, 100n);
  assert.equal(a.storagePeakBytes, 13n);
  assert.equal(a.storageBytesMoved, 6n);
  assert.equal(lines[2].transferBytes, 8n);
});

test('the window starts days-1 before today, in UTC', () => {
  assert.equal(windowStart(30, new Date('2026-03-02T23:59:00Z')), '2026-02-01');
  assert.equal(windowStart(1, new Date('2026-03-02T00:00:00Z')), '2026-03-02');
});
