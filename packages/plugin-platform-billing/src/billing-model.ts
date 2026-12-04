// Pure shaping of rows the generated SDK returns. Counts and amounts arrive as
// BigInt strings; they are summed as bigint so large totals stay exact.

export type RevenueRow = {
  planId?: string | null;
  lifecycle?: string | null;
  currency?: string | null;
  customers?: string | null;
  paying?: string | null;
  mrrMinor?: string | null;
};

export type RevenueOverview = { customers: bigint; paying: bigint; mrr: { currency: string; mrrMinor: bigint }[] };

export function big(value: string | number | null | undefined): bigint {
  if (value == null || value === '') return 0n;
  return BigInt(value);
}

/**
 * Customers and paying customers are counted once across every row. MRR is one
 * amount per currency, because amounts in different currencies are never added;
 * rows without a currency (customers with no plan) carry no revenue.
 */
export function revenueOverview(rows: RevenueRow[]): RevenueOverview {
  const overview: RevenueOverview = { customers: 0n, paying: 0n, mrr: [] };
  const mrr = new Map<string, bigint>();
  for (const row of rows) {
    overview.customers += big(row.customers);
    overview.paying += big(row.paying);
    const currency = (row.currency ?? '').toLowerCase();
    if (currency) mrr.set(currency, (mrr.get(currency) ?? 0n) + big(row.mrrMinor));
  }
  overview.mrr = [...mrr].map(([currency, mrrMinor]) => ({ currency, mrrMinor })).sort((a, b) => a.currency.localeCompare(b.currency));
  return overview;
}

export type PaymentState = { providerStatus?: string | null; pastDueSince?: string | null; graceDeadlineAt?: string | null };

/** Why an account is not simply active, from the provider's payment state. */
export function paymentReason(payment: PaymentState | undefined): string | null {
  if (!payment?.pastDueSince) return null;
  const since = `Payment past due since ${payment.pastDueSince.slice(0, 10)}`;
  return payment.graceDeadlineAt ? `${since}, grace ends ${payment.graceDeadlineAt.slice(0, 10)}` : since;
}

// Amounts are in the billing provider's minor units, so the digits follow the
// provider's (Stripe's) currency tables rather than display conventions: HUF and
// TWD are stored with two decimals even though they are shown with none.
const ZERO_DECIMAL = new Set(['bif', 'clp', 'djf', 'gnf', 'jpy', 'kmf', 'krw', 'mga', 'pyg', 'rwf', 'ugx', 'vnd', 'vuv', 'xaf', 'xof', 'xpf']);
const THREE_DECIMAL = new Set(['bhd', 'jod', 'kwd', 'omr', 'tnd']);

function fractionDigits(currency: string): number {
  const code = currency.toLowerCase();
  return ZERO_DECIMAL.has(code) ? 0 : THREE_DECIMAL.has(code) ? 3 : 2;
}

export function formatMoney(minor: bigint, currency: string): string {
  const code = currency.toUpperCase();
  if (!code) return minor.toString();
  const digits = fractionDigits(code);
  const sign = minor < 0n ? '-' : '';
  const abs = minor < 0n ? -minor : minor;
  const unit = 10n ** BigInt(digits);
  const whole = (abs / unit).toLocaleString('en-US');
  const fraction = digits ? `.${(abs % unit).toString().padStart(digits, '0')}` : '';
  return `${sign}${whole}${fraction} ${code}`;
}

export function formatBytes(bytes: bigint): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let value = Number(bytes);
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${unit === 0 ? value : value.toFixed(1)} ${units[unit]}`;
}

export type ComputeRow = { databaseId?: string | null; totalCalls?: string | null; failed?: string | null; totalDurationMs?: string | null };
export type InferenceRow = { databaseId?: string | null; requestCount?: string | null; totalTokens?: string | null };
export type StorageRow = { databaseId?: string | null; date?: string | null; bytesUploaded?: string | null; bytesDownloaded?: string | null; peakBytes?: string | null };
export type TransferRow = { databaseId?: string | null; totalRequests?: string | null; totalBytes?: string | null };

export type DatabaseUsage = {
  databaseId: string;
  computeCalls: bigint;
  computeFailed: bigint;
  computeMs: bigint;
  inferenceRequests: bigint;
  inferenceTokens: bigint;
  storagePeakBytes: bigint;
  storageBytesMoved: bigint;
  transferRequests: bigint;
  transferBytes: bigint;
};

export type UsageRows = { compute: ComputeRow[]; inference: InferenceRow[]; storage: StorageRow[]; transfer: TransferRow[] };

/** Daily summary rows rolled up to one line per database, busiest compute first. */
export function usageByDatabase(rows: UsageRows): DatabaseUsage[] {
  const byId = new Map<string, DatabaseUsage>();
  const line = (databaseId: string | null | undefined) => {
    const id = databaseId ?? '';
    let usage = byId.get(id);
    if (!usage) {
      usage = {
        databaseId: id, computeCalls: 0n, computeFailed: 0n, computeMs: 0n, inferenceRequests: 0n,
        inferenceTokens: 0n, storagePeakBytes: 0n, storageBytesMoved: 0n, transferRequests: 0n, transferBytes: 0n,
      };
      byId.set(id, usage);
    }
    return usage;
  };
  for (const row of rows.compute) {
    const usage = line(row.databaseId);
    usage.computeCalls += big(row.totalCalls);
    usage.computeFailed += big(row.failed);
    usage.computeMs += big(row.totalDurationMs);
  }
  for (const row of rows.inference) {
    const usage = line(row.databaseId);
    usage.inferenceRequests += big(row.requestCount);
    usage.inferenceTokens += big(row.totalTokens);
  }
  // Rows are one per bucket per day. A database's size on a day is its buckets
  // added together; across days it is a high-water mark, so take the largest day.
  const dayPeaks = new Map<string, bigint>();
  for (const row of rows.storage) {
    const usage = line(row.databaseId);
    const day = `${usage.databaseId} ${row.date ?? ''}`;
    const peak = (dayPeaks.get(day) ?? 0n) + big(row.peakBytes);
    dayPeaks.set(day, peak);
    if (peak > usage.storagePeakBytes) usage.storagePeakBytes = peak;
    usage.storageBytesMoved += big(row.bytesUploaded) + big(row.bytesDownloaded);
  }
  for (const row of rows.transfer) {
    const usage = line(row.databaseId);
    usage.transferRequests += big(row.totalRequests);
    usage.transferBytes += big(row.totalBytes);
  }
  return [...byId.values()].sort((a, b) =>
    a.computeCalls === b.computeCalls ? a.databaseId.localeCompare(b.databaseId) : a.computeCalls > b.computeCalls ? -1 : 1,
  );
}

/** The first day of a window ending today, as the `YYYY-MM-DD` a Date column filters on. */
export function windowStart(days: number, now = new Date()): string {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - (days - 1)));
  return start.toISOString().slice(0, 10);
}

/** The plan's name; the id only when the plan catalog has no row for it. */
export function planLabel(row: { planId?: string | null; planName?: string | null }): string {
  return row.planName ?? row.planId ?? 'No plan';
}
