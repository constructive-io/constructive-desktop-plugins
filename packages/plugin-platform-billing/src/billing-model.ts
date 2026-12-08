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

export type ComputeRow = { databaseId?: string | null; taskIdentifier?: string | null; totalCalls?: string | null; failed?: string | null; totalDurationMs?: string | null };
export type InferenceRow = { databaseId?: string | null; model?: string | null; requestCount?: string | null; totalTokens?: string | null };
export type StorageRow = { databaseId?: string | null; date?: string | null; peakBytes?: string | null };
export type LedgerRow = { meterSlug?: string | null; ledgerClass?: string | null; entryType?: string | null; delta?: string | null };

export type DatabaseUsage = {
  databaseId: string;
  computeCalls: bigint;
  computeFailed: bigint;
  computeMs: bigint;
  inferenceRequests: bigint;
  inferenceTokens: bigint;
  storagePeakBytes: bigint;
};

export type UsageRows = { compute: ComputeRow[]; inference: InferenceRow[]; storage: StorageRow[] };

/** Daily summary rows rolled up to one line per database, busiest compute first. */
export function usageByDatabase(rows: UsageRows): DatabaseUsage[] {
  const byId = new Map<string, DatabaseUsage>();
  const line = (databaseId: string | null | undefined) => {
    const id = databaseId ?? '';
    let usage = byId.get(id);
    if (!usage) {
      usage = {
        databaseId: id, computeCalls: 0n, computeFailed: 0n, computeMs: 0n, inferenceRequests: 0n,
        inferenceTokens: 0n, storagePeakBytes: 0n,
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

export type TrendRow = { month?: string | null; amountMinor?: string | null; currency?: string | null };
export type TrendSeries = { currency: string; points: { month: string; amountMinor: bigint }[] };

/**
 * Monthly MRR rows grouped per currency, oldest first. Amounts in different
 * currencies are never added together, so each currency keeps its own series.
 */
export function revenueTrend(rows: TrendRow[], months = 12): TrendSeries[] {
  const byCurrency = new Map<string, Map<string, bigint>>();
  for (const row of rows) {
    const currency = (row.currency ?? '').toLowerCase();
    const month = row.month ?? '';
    if (!currency || !month) continue;
    const series = byCurrency.get(currency) ?? new Map<string, bigint>();
    series.set(month, (series.get(month) ?? 0n) + big(row.amountMinor));
    byCurrency.set(currency, series);
  }
  return [...byCurrency.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, series]) => ({
      currency,
      points: [...series.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .slice(-months)
        .map(([month, amountMinor]) => ({ month, amountMinor })),
    }));
}

/** The `YYYY-MM` a trend row's month is labelled with. */
export function trendMonth(month: string): string {
  return month.slice(0, 7);
}

export type LifecycleSlice = { lifecycle: string; count: number };

/** Customers per lifecycle, largest first, with unknown lifecycles kept visible. */
export function lifecycleMix(customers: { lifecycle?: string | null }[]): LifecycleSlice[] {
  const counts = new Map<string, number>();
  for (const customer of customers) {
    const lifecycle = customer.lifecycle?.trim().toLowerCase() || 'unknown';
    counts.set(lifecycle, (counts.get(lifecycle) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([lifecycle, count]) => ({ lifecycle, count }))
    .sort((a, b) => b.count - a.count || a.lifecycle.localeCompare(b.lifecycle));
}

export type RiskSummary = { atRisk: number; pastDue: number; grace: number; suspended: number; review: number };

/** Customers a person should look at: past due, in grace, suspended, or needing review. */
export function riskSummary(
  customers: { lifecycle?: string | null; reviewReason?: string | null; payment?: PaymentState | null }[],
): RiskSummary {
  const summary: RiskSummary = { atRisk: 0, pastDue: 0, grace: 0, suspended: 0, review: 0 };
  for (const customer of customers) {
    const lifecycle = (customer.lifecycle ?? '').toLowerCase();
    if (lifecycle === 'grace') summary.grace += 1;
    if (lifecycle === 'suspended') summary.suspended += 1;
    if (customer.payment?.pastDueSince) summary.pastDue += 1;
    if (lifecycle === 'grace' || lifecycle === 'suspended' || customer.payment?.pastDueSince) summary.atRisk += 1;
    if (customer.reviewReason) summary.review += 1;
  }
  return summary;
}

/** The review reasons the provider-state seam records (constructive-db observation_functions.sql). */
const REVIEW_REASONS: Record<string, string> = {
  over_target_limits: 'over the limits of their scheduled plan',
  unknown_price: 'on a price no plan offers',
  multiple_subscriptions: 'with more than one live subscription',
  paid_after_end: 'paid after their plan ended',
};

/** One review reason in words, or the recorded reason when it is not one the seam documents. */
export function reviewReasonText(reason: string): string {
  return REVIEW_REASONS[reason] ?? reason;
}

/** What the customers needing review have in common, by reason, most common first. */
export function reviewDetail(customers: { reviewReason?: string | null }[]): string {
  const counts = new Map<string, number>();
  for (const { reviewReason } of customers) if (reviewReason) counts.set(reviewReason, (counts.get(reviewReason) ?? 0) + 1);
  return [...counts]
    .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
    .map(([reason, n]) => `${n} ${REVIEW_REASONS[reason] ?? reason}`)
    .join(' · ');
}

/**
 * Megabytes of static egress charged in the window. The static gateway meters bytes on `transfer_mb`
 * (whole MiB per owner), so the ledger is the record; the ledger row names the payer, not a database.
 */
export function transferMegabytes(rows: LedgerRow[]): bigint {
  let total = 0n;
  // Only increments are egress: record_usage books credit coverage on the same meter as a negative
  // 'credits_consumed' usage row, which is how it was paid for, not fewer bytes served.
  for (const row of rows) if (row.meterSlug === 'transfer_mb' && row.entryType === 'increment') total += big(row.delta);
  return total;
}

type ChangeFields = { scheduledState?: string | null; scheduledEffectiveAt?: string | null; cancelAt?: string | null };

/** A customer's pending changes: a scheduled plan change, a subscription set to end, or both. */
export function scheduledChange(row: ChangeFields): string {
  const parts: string[] = [];
  if (row.scheduledState) parts.push(`${row.scheduledState} on ${(row.scheduledEffectiveAt ?? '').slice(0, 10)}`);
  if (row.cancelAt) parts.push(`cancels on ${row.cancelAt.slice(0, 10)}`);
  return parts.length ? parts.join(' · ') : '—';
}

/** Customers whose subscription is set to end, and the first day one of them leaves. */
export function upcomingCancellations(rows: { cancelAt?: string | null }[]): { count: number; first: string | null } {
  const dates = rows.map((row) => row.cancelAt).filter((value): value is string => Boolean(value)).sort();
  return { count: dates.length, first: dates.length ? dates[0].slice(0, 10) : null };
}

export type UsageTotals = {
  computeCalls: bigint;
  computeFailed: bigint;
  computeMs: bigint;
  inferenceRequests: bigint;
  inferenceTokens: bigint;
  storagePeakBytes: bigint;
};

/** One total per metric across every database line. */
export function usageTotals(lines: DatabaseUsage[]): UsageTotals {
  const totals: UsageTotals = {
    computeCalls: 0n, computeFailed: 0n, computeMs: 0n, inferenceRequests: 0n, inferenceTokens: 0n,
    storagePeakBytes: 0n,
  };
  for (const line of lines) {
    totals.computeCalls += line.computeCalls;
    totals.computeFailed += line.computeFailed;
    totals.computeMs += line.computeMs;
    totals.inferenceRequests += line.inferenceRequests;
    totals.inferenceTokens += line.inferenceTokens;
    // Each line is one database's high-water mark, so the platform total is their sum.
    totals.storagePeakBytes += line.storagePeakBytes;
  }
  return totals;
}

export type TaskUsage = { taskIdentifier: string; calls: bigint; failed: bigint };

/** Compute calls grouped by task, busiest first. */
export function topTasks(rows: ComputeRow[], limit = 5): TaskUsage[] {
  const byTask = new Map<string, TaskUsage>();
  for (const row of rows) {
    const taskIdentifier = row.taskIdentifier?.trim() || 'unknown';
    const usage = byTask.get(taskIdentifier) ?? { taskIdentifier, calls: 0n, failed: 0n };
    usage.calls += big(row.totalCalls);
    usage.failed += big(row.failed);
    byTask.set(taskIdentifier, usage);
  }
  return [...byTask.values()]
    .sort((a, b) => (a.calls === b.calls ? a.taskIdentifier.localeCompare(b.taskIdentifier) : a.calls > b.calls ? -1 : 1))
    .slice(0, limit);
}

export type ModelUsage = { model: string; requests: bigint; tokens: bigint };

/** Inference requests grouped by model, most tokens first. */
export function topModels(rows: InferenceRow[], limit = 5): ModelUsage[] {
  const byModel = new Map<string, ModelUsage>();
  for (const row of rows) {
    const model = row.model?.trim() || 'unknown';
    const usage = byModel.get(model) ?? { model, requests: 0n, tokens: 0n };
    usage.requests += big(row.requestCount);
    usage.tokens += big(row.totalTokens);
    byModel.set(model, usage);
  }
  return [...byModel.values()]
    .sort((a, b) => (a.tokens === b.tokens ? a.model.localeCompare(b.model) : a.tokens > b.tokens ? -1 : 1))
    .slice(0, limit);
}

/** A database's display name when the platform directory has one, else its id. */
/** A UUID cut to its first 8 characters for a narrow column; anything else is returned as is. */
export function shortId(value: string): string {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(value) ? `${value.slice(0, 8)}…` : value;
}

export function databaseLabel(databaseId: string, names: ReadonlyMap<string, string>): string {
  if (!databaseId) return 'Platform';
  return names.get(databaseId) || databaseId;
}

/** The plan's name; the id only when the plan catalog has no row for it. */
export function planLabel(row: { planId?: string | null; planName?: string | null }): string {
  return row.planName ?? row.planId ?? 'No plan';
}
