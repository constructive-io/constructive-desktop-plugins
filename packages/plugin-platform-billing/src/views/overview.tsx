import { Badge } from '@constructive-io/ui/badge';

import type { createBillingApi } from '../billing-api';
import {
  big, databaseLabel, formatBytes, formatMoney, lifecycleMix, revenueOverview, revenueTrend, reviewDetail, riskSummary, shortId, trendMonth, upcomingCancellations, usageByDatabase, usageTotals,
} from '../billing-model';
import type { PlatformDatabase, SuspendedDatabase, createPlatformApi } from '../platform-api';
import { useLoad } from '../use-load';
import { Bars, BillingError, BillingState, Panel, Partial, ShareBar, Stat, Table } from './kit';

type Api = ReturnType<typeof createBillingApi>;
type PlatformApi = ReturnType<typeof createPlatformApi>;

const count = (value: bigint) => value.toLocaleString('en-US');
const day = (value: string | null | undefined) => (value ? value.slice(0, 10) : '—');
const LIFECYCLE_CLASSES = [
  'bg-primary/70', 'bg-foreground/30', 'bg-destructive/60', 'bg-foreground/20', 'bg-primary/40', 'bg-foreground/50',
];

function Attention({ item }: { item: { title: string; detail: string; tone?: 'warning' | 'danger' } }) {
  return (
    <li className='flex items-start gap-3 py-2'>
      <span
        aria-hidden='true'
        className={`mt-1.5 size-2 shrink-0 rounded-full ${item.tone === 'danger' ? 'bg-destructive' : 'bg-foreground/40'}`}
      />
      <span className='min-w-0 flex-1'>
        <span className='block text-sm font-medium'>{item.title}</span>
        <span className='block text-xs text-muted-foreground'>{item.detail}</span>
      </span>
    </li>
  );
}

export function Overview({ api, platformApi, version, retry, days }: { api: Api; platformApi: PlatformApi; version: number; retry: () => void; days: number }) {
  const load = useLoad(async () => {
    const directories = platformApi.databases().then(
      (value) => ({ ...value, failed: false }),
      () => ({ rows: [] as PlatformDatabase[], complete: true, failed: true }),
    );
    const standing = platformApi.suspended().then(
      (value) => ({ ...value, failed: false }),
      () => ({ rows: [] as SuspendedDatabase[], complete: true, failed: true }),
    );
    const [revenue, customers, trend, usage, health, sync, payments, databases, suspendedDatabases] = await Promise.all([
      api.revenue(), api.customers(), api.trend(), api.usage(days), api.health(), api.usageSync(), api.paymentsAfterEnd(), directories, standing,
    ]);
    return { revenue, customers, trend, usage, health, sync, payments, databases, suspendedDatabases };
  }, [api, platformApi, version, days]);

  if (load.state === 'loading') return <BillingState loading title='Loading platform billing…' description='Reading revenue, customers, usage and billing checks.' />;
  if (load.state === 'error') return <BillingError retry={retry} />;

  const { revenue, customers, trend, usage, health, sync, payments, databases, suspendedDatabases } = load.value;
  if (!customers.rows.length && !revenue.rows.length && !payments.rows.length && !health.rows.length) return <BillingState title='No billing customers yet' description='The overview fills in when billing activity begins.' />;

  const overview = revenueOverview(revenue.rows);
  const risk = riskSummary(customers.rows);
  const mix = lifecycleMix(customers.rows);
  const series = revenueTrend(trend.rows);
  const lines = usageByDatabase(usage.rows);
  const totals = usageTotals(lines);
  const names = new Map(databases.rows.map((database) => [database.id, database.name || database.label || database.id]));
  const suspended = suspendedDatabases.rows;
  const notReady = health.rows.filter((row) => row.ready === false);
  const pending = big(sync?.pending);
  const partial = !revenue.complete || !customers.complete || !trend.complete || !usage.complete || !health.complete || !payments.complete || !suspendedDatabases.complete || (!databases.complete && !databases.failed);

  const attention: { title: string; detail: string; tone?: 'warning' | 'danger' }[] = [];
  if (risk.atRisk > 0) {
    attention.push({
      title: `${risk.atRisk.toLocaleString('en-US')} ${risk.atRisk === 1 ? 'customer is' : 'customers are'} past due, in grace or suspended`,
      detail: `${risk.pastDue} past due · ${risk.grace} in grace · ${risk.suspended} suspended`,
      tone: risk.pastDue > 0 ? 'danger' : 'warning',
    });
  }
  if (risk.review > 0) {
    attention.push({
      title: `${risk.review} ${risk.review === 1 ? 'customer needs' : 'customers need'} review`,
      detail: reviewDetail(customers.rows),
    });
  }
  const leaving = upcomingCancellations(customers.rows);
  if (leaving.count > 0) {
    attention.push({
      title: `${leaving.count} ${leaving.count === 1 ? 'customer cancels' : 'customers cancel'} at period end`,
      detail: `The first subscription ends on ${leaving.first}.`,
      tone: 'warning',
    });
  }
  if (suspended.length > 0) {
    attention.push({
      title: `${suspended.length} ${suspended.length === 1 ? 'database is' : 'databases are'} suspended`,
      detail: suspended.slice(0, 3).map((database) => database.name || database.id).join(', '),
      tone: 'danger',
    });
  }
  if (notReady.length > 0) {
    attention.push({
      title: `${notReady.length} billing ${notReady.length === 1 ? 'check is' : 'checks are'} not ready`,
      detail: notReady[0].nextStep || 'Run the billing doctor and fix the failing checks.',
      tone: 'warning',
    });
  }
  if (pending > 0n) {
    attention.push({
      title: `${count(pending)} usage ${pending === 1n ? 'report is' : 'reports are'} pending`,
      detail: sync?.lastRunAt ? `Last run ${sync.lastRunAt.slice(0, 10)}.` : 'The provider has not received them yet.',
    });
  }

  const top = lines.slice(0, 5);

  return (
    <div className='@container flex min-h-0 flex-1 flex-col overflow-auto'>
      {partial ? <Partial /> : null}
      <div className='grid gap-3 p-3 @sm:grid-cols-2 @2xl:grid-cols-4'>
        <Stat label='Customers' value={count(overview.customers)} />
        <Stat label='Paying' value={count(overview.paying)} />
        {overview.mrr.length ? (
          overview.mrr.map((total) => (
            <Stat key={total.currency} label={`MRR (${total.currency.toUpperCase()})`} value={formatMoney(total.mrrMinor, total.currency)} />
          ))
        ) : (
          <Stat label='Monthly recurring revenue' value='0' />
        )}
      </div>

      <div className='grid gap-3 px-3 pb-3 @2xl:grid-cols-2'>
        <Panel
          title='Needs attention'
          description={attention.length || payments.rows.length ? undefined : 'Nothing right now.'}
        >
          {attention.length ? (
            <ul className='flex flex-col'>
              {attention.map((item) => (
                <Attention key={item.title} item={item} />
              ))}
            </ul>
          ) : payments.rows.length ? null : (
            <p className='flex items-center gap-2 text-sm text-muted-foreground'>
              Payments, billing checks and standing are in order.
            </p>
          )}
          {payments.rows.length ? (
            <div className={attention.length ? 'mt-3 border-t border-border pt-3' : undefined}>
              <h3 className='text-sm font-medium'>Paid after the plan ended</h3>
              <p className='text-xs text-muted-foreground'>
                Money taken for a period no plan covers. Refund it in the provider, or reinstate the plan.
              </p>
              <ul className='mt-1 flex flex-col'>
                {payments.rows.map((payment) => (
                  <li key={`${payment.entityId}-${payment.paidAt}`} className='flex items-start gap-3 py-2'>
                    <span className='min-w-0 flex-1'>
                      <span className='block text-sm'>
                        <span className='font-mono text-xs'>{payment.entityId}</span> paid{' '}
                        <span className='tabular-nums'>{formatMoney(big(payment.amountPaid), payment.currency ?? '')}</span>
                      </span>
                      <span className='block text-xs text-muted-foreground tabular-nums'>
                        Paid {day(payment.paidAt)} · plan ended {day(payment.endedAt)}
                      </span>
                    </span>
                    {payment.hostedInvoiceUrl ? (
                      <a
                        href={payment.hostedInvoiceUrl}
                        target='_blank'
                        rel='noreferrer'
                        className='mt-0.5 shrink-0 text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground'
                      >
                        Invoice
                      </a>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </Panel>

        <Panel title='Customers by lifecycle'>
          {mix.length ? (
            <ShareBar
              parts={mix.map((slice, index) => ({
                label: slice.lifecycle,
                count: slice.count,
                className: LIFECYCLE_CLASSES[index % LIFECYCLE_CLASSES.length],
              }))}
            />
          ) : (
            <p className='text-sm text-muted-foreground'>No lifecycle data.</p>
          )}
        </Panel>
      </div>

      <div className='grid gap-3 px-3 pb-3 @2xl:grid-cols-2'>
        <Panel title='Revenue' description={series.length ? `Paid invoices per month, last ${series[0].points.length} months` : undefined}>
          {series.length ? (
            <div className='flex flex-col gap-4'>
              {series.map((trendSeries) => (
                <Bars
                  key={trendSeries.currency}
                  label={trendSeries.currency.toUpperCase()}
                  points={trendSeries.points.map((point) => ({ label: trendMonth(point.month), value: point.amountMinor }))}
                  format={(value) => formatMoney(value, trendSeries.currency)}
                />
              ))}
            </div>
          ) : (
            <p className='text-sm text-muted-foreground'>No revenue history yet.</p>
          )}
        </Panel>

        <Panel title='Top databases' description={databases.failed ? 'Database names unavailable; showing ids' : `Compute calls, last ${days} days`}>
          {top.length ? (
            <ul className='flex flex-col gap-2 text-sm'>
              {top.map((line) => (
                <li key={line.databaseId} className='flex items-center gap-2'>
                  <span className='min-w-0 flex-1 truncate' title={databaseLabel(line.databaseId, names)}>{shortId(databaseLabel(line.databaseId, names))}</span>
                  <span className='text-muted-foreground tabular-nums'>{count(line.computeCalls)} calls</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className='text-sm text-muted-foreground'>No usage in this window.</p>
          )}
        </Panel>
      </div>

      <div className='grid gap-3 px-3 pb-3 @2xl:grid-cols-2'>
        <Panel title='Usage totals' description={`Last ${days} days`}>
          <dl className='grid grid-cols-2 gap-3 text-sm'>
            <div><dt className='text-xs text-muted-foreground'>Compute calls</dt><dd className='tabular-nums'>{count(totals.computeCalls)}</dd></div>
            <div><dt className='text-xs text-muted-foreground'>Failed calls</dt><dd className='tabular-nums'>{count(totals.computeFailed)}</dd></div>
            <div><dt className='text-xs text-muted-foreground'>Inference tokens</dt><dd className='tabular-nums'>{count(totals.inferenceTokens)}</dd></div>
            <div><dt className='text-xs text-muted-foreground'>Storage peak</dt><dd className='tabular-nums'>{formatBytes(totals.storagePeakBytes)}</dd></div>
          </dl>
        </Panel>

        <Panel title='Billing checks' description={health.rows.length ? `${health.rows.length} databases checked` : undefined}>
          {health.rows.length ? (
            <Table head={['Database', 'Status', 'Next step']}>
              {health.rows.map((row) => (
                <tr key={row.id}>
                  <td className='truncate'>{databaseLabel(row.databaseId ?? '', names)}</td>
                  <td>
                    {row.ready === false ? (
                      <Badge variant='destructive'>Not ready</Badge>
                    ) : row.ready === true ? (
                      <Badge variant='outline'>Ready</Badge>
                    ) : (
                      <Badge variant='outline'>Unknown</Badge>
                    )}
                  </td>
                  <td className='text-xs text-muted-foreground'>{row.nextStep || '—'}</td>
                </tr>
              ))}
            </Table>
          ) : (
            <p className='text-sm text-muted-foreground'>No billing check results.</p>
          )}
        </Panel>
      </div>
    </div>
  );
}
