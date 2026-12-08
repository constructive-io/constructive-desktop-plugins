import { focusRingClass, IconTile, Panel, ToneBadge, type Tone } from '@constructive-io/ui/workspace-kit';
import {
  Activity, ArrowRight, CalendarX, CircleCheck, Database, ExternalLink, HardDrive, Hourglass, type LucideIcon, PlugZap, ReceiptText, RefreshCcw, ShieldAlert, Users, Wallet,
} from 'lucide-react';

import type { createBillingApi } from '../billing-api';
import type { Tab } from '../billing-screen';
import {
  big, databaseLabel, formatBytes, formatMoney, lifecycleMix, revenueOverview, revenueTrend, reviewDetail, riskSummary, shortId, trendMonth, upcomingCancellations, usageByDatabase, usageTotals,
} from '../billing-model';
import type { PlatformDatabase, SuspendedDatabase, createPlatformApi } from '../platform-api';
import { useLoad } from '../use-load';
import { Bars, BillingError, BillingState, DatabaseName, enter, humanize, LIFECYCLE_FILL, Partial, RankedList, ShareBar, type StatItem, Stats, ViewBody } from './kit';

type Api = ReturnType<typeof createBillingApi>;
type PlatformApi = ReturnType<typeof createPlatformApi>;

type AttentionItem = {
  id: string;
  icon: LucideIcon;
  tone: Tone;
  title: string;
  detail: string;
  /** The tab that shows these rows, when one does. */
  tab?: Tab;
  /** The provider's page for this item, when it has one. */
  href?: string;
};

const count = (value: bigint | number) => value.toLocaleString('en-US');
const day = (value: string | null | undefined) => (value ? value.slice(0, 10) : '—');

function Attention({ item, open }: { item: AttentionItem; open: (tab: Tab) => void }) {
  const body = (
    <>
      <IconTile icon={item.icon} tone={item.tone} />
      <span className='min-w-0 flex-1'>
        <span className='block text-[0.8125rem] font-medium text-foreground [overflow-wrap:anywhere]'>{item.title}</span>
        <span title={item.detail} className='line-clamp-3 block text-pretty text-xs text-muted-foreground [overflow-wrap:anywhere]'>
          {item.detail}
        </span>
      </span>
    </>
  );
  const rowClass = '-mx-2 flex w-[calc(100%+1rem)] items-start gap-3 rounded-lg px-2 py-2 text-start';
  if (item.tab) {
    const tab = item.tab;
    return (
      <li>
        <button type='button' onClick={() => open(tab)} className={`${rowClass} cursor-pointer hover:bg-overlay-hover ${focusRingClass}`}>
          {body}
          <ArrowRight aria-hidden='true' className='mt-1.5 size-3.5 shrink-0 text-subtle-foreground rtl:-scale-x-100' />
        </button>
      </li>
    );
  }
  return (
    <li className={rowClass}>
      {body}
      {item.href ? (
        <a
          href={item.href}
          target='_blank'
          rel='noreferrer'
          className={`mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-overlay-hover hover:text-foreground ${focusRingClass}`}
        >
          Invoice
          <ExternalLink aria-hidden='true' className='size-3' />
        </a>
      ) : null}
    </li>
  );
}

export function Overview({ api, platformApi, version, retry, days, open }: { api: Api; platformApi: PlatformApi; version: number; retry: () => void; days: number; open: (tab: Tab) => void }) {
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

  const attention: AttentionItem[] = [];
  if (risk.atRisk > 0) {
    attention.push({
      id: 'at-risk',
      icon: Hourglass,
      tone: risk.pastDue > 0 ? 'danger' : 'warning',
      title: `${count(risk.atRisk)} ${risk.atRisk === 1 ? 'customer is' : 'customers are'} past due, in grace or suspended`,
      detail: `${risk.pastDue} past due · ${risk.grace} in grace · ${risk.suspended} suspended`,
      tab: 'customers',
    });
  }
  if (risk.review > 0) {
    attention.push({
      id: 'review',
      icon: ShieldAlert,
      tone: 'violet',
      title: `${risk.review} ${risk.review === 1 ? 'customer needs' : 'customers need'} review`,
      detail: reviewDetail(customers.rows),
      tab: 'customers',
    });
  }
  const leaving = upcomingCancellations(customers.rows);
  if (leaving.count > 0) {
    attention.push({
      id: 'leaving',
      icon: CalendarX,
      tone: 'warning',
      title: `${leaving.count} ${leaving.count === 1 ? 'customer cancels' : 'customers cancel'} at period end`,
      detail: `The first subscription ends on ${leaving.first}.`,
      tab: 'customers',
    });
  }
  for (const payment of payments.rows) {
    attention.push({
      id: `paid-${payment.entityId}-${payment.paidAt}`,
      icon: ReceiptText,
      tone: 'danger',
      title: `${shortId(payment.entityId)} paid ${formatMoney(big(payment.amountPaid), payment.currency ?? '')} after the plan ended`,
      detail: `Paid ${day(payment.paidAt)}, plan ended ${day(payment.endedAt)}. Refund it in the provider, or reinstate the plan.`,
      href: payment.hostedInvoiceUrl ?? undefined,
    });
  }
  if (suspended.length > 0) {
    attention.push({
      id: 'suspended',
      icon: Database,
      tone: 'danger',
      title: `${suspended.length} ${suspended.length === 1 ? 'database is' : 'databases are'} suspended`,
      detail: suspended.slice(0, 3).map((database) => database.name || shortId(database.id)).join(', '),
    });
  }
  if (notReady.length > 0) {
    attention.push({
      id: 'checks',
      icon: PlugZap,
      tone: 'warning',
      title: `${notReady.length} billing ${notReady.length === 1 ? 'check is' : 'checks are'} not ready`,
      detail: `${notReady
        .slice(0, 3)
        .map((row) => {
          const label = databaseLabel(row.databaseId ?? '', names);
          return label === row.databaseId ? shortId(label) : label;
        })
        .join(', ')} · steps under Billing checks`,
    });
  }
  if (pending > 0n) {
    attention.push({
      id: 'usage-sync',
      icon: RefreshCcw,
      tone: 'info',
      title: `${count(pending)} usage ${pending === 1n ? 'report is' : 'reports are'} pending`,
      detail: sync?.lastRunAt ? `Last run ${sync.lastRunAt.slice(0, 10)}.` : 'The provider has not received them yet.',
    });
  }

  const stats: StatItem[] = [
    ...(overview.mrr.length
      ? overview.mrr.map((total) => ({ icon: Wallet, label: overview.mrr.length > 1 ? `Monthly recurring, ${total.currency.toUpperCase()}` : 'Monthly recurring', value: formatMoney(total.mrrMinor, total.currency), hint: `${count(overview.paying)} paying` }))
      : [{ icon: Wallet, label: 'Monthly recurring', value: '—', hint: 'No paid plans yet' }]),
    { icon: Users, label: 'Customers', value: count(overview.customers), hint: risk.atRisk ? `${count(risk.atRisk)} at risk` : 'None at risk' },
    { icon: Activity, label: 'Compute calls', value: count(totals.computeCalls), hint: `Last ${days} days` },
    { icon: HardDrive, label: 'Storage held', value: formatBytes(totals.storagePeakBytes), hint: 'Largest day, all databases' },
  ];

  const top = lines.slice(0, 5);
  const busiest = top.length ? Number(top[0].computeCalls) || 1 : 1;

  return (
    <ViewBody>
      {partial ? <Partial /> : null}
      <Stats items={stats} />

      <div className='grid grid-cols-1 items-start gap-3 @2xl/view:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] @3xl/view:gap-4'>
        <div className='flex flex-col gap-3 @3xl/view:gap-4'>
          <Panel {...enter(1)} title='Needs attention' description={attention.length ? undefined : 'Nothing right now.'}>
            {attention.length ? (
              <ul className='flex flex-col gap-1'>
                {attention.map((item) => (
                  <Attention key={item.id} item={item} open={open} />
                ))}
              </ul>
            ) : (
              <p className='flex items-center gap-2 text-[0.8125rem] text-muted-foreground'>
                <CircleCheck aria-hidden='true' className='size-4 text-success' />
                Payments, billing checks and standing are in order.
              </p>
            )}
          </Panel>

          <Panel {...enter(2)} title='Billing checks' description={health.rows.length ? `${health.rows.length} ${health.rows.length === 1 ? 'database' : 'databases'} checked` : undefined} bodyClassName='px-0 pb-1'>
            {health.rows.length ? (
              <ul>
                {health.rows.map((row) => (
                  <li key={row.id} className='flex items-start gap-3 border-t border-border px-4 py-2.5'>
                    <span className='flex min-w-0 flex-1 flex-col'>
                      <DatabaseName label={databaseLabel(row.databaseId ?? '', names)} className='text-[0.8125rem]' />
                      {row.nextStep ? <span className='text-pretty text-xs text-muted-foreground'>{row.nextStep}</span> : null}
                    </span>
                    {row.ready === false ? (
                      <ToneBadge tone='danger'>Not ready</ToneBadge>
                    ) : row.ready === true ? (
                      <ToneBadge tone='success'>Ready</ToneBadge>
                    ) : (
                      <ToneBadge tone='neutral'>Unknown</ToneBadge>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className='px-4 pb-3 text-[0.8125rem] text-muted-foreground'>No billing check results.</p>
            )}
          </Panel>
        </div>

        <div className='flex flex-col gap-3 @3xl/view:gap-4'>
          <Panel {...enter(2)} title='Revenue' description={series.length ? `Paid invoices per month, last ${series[0].points.length} months` : undefined}>
            {series.length ? (
              <div className='flex flex-col gap-4'>
                {series.map((trendSeries) => (
                  <div key={trendSeries.currency}>
                    {series.length > 1 ? <p className='text-xs text-muted-foreground'>{trendSeries.currency.toUpperCase()}</p> : null}
                    <Bars
                      label={`Paid invoices in ${trendSeries.currency.toUpperCase()}`}
                      points={trendSeries.points.map((point) => ({ label: trendMonth(point.month), value: point.amountMinor }))}
                      format={(value) => formatMoney(value, trendSeries.currency)}
                    />
                  </div>
                ))}
              </div>
            ) : (
              <p className='text-[0.8125rem] text-muted-foreground'>No revenue history yet.</p>
            )}
          </Panel>

          <Panel {...enter(3)} title='Customers by lifecycle'>
            {mix.length ? (
              <ShareBar
                parts={mix.map((slice) => ({
                  key: slice.lifecycle,
                  label: humanize(slice.lifecycle),
                  count: slice.count,
                  className: LIFECYCLE_FILL[slice.lifecycle] ?? 'bg-foreground/25',
                }))}
              />
            ) : (
              <p className='text-[0.8125rem] text-muted-foreground'>No lifecycle data.</p>
            )}
          </Panel>

          <Panel {...enter(4)} title='Busiest databases' description={databases.failed ? 'Database names unavailable; showing ids' : `Compute calls, last ${days} days`}>
            <RankedList
              empty='No usage in this window.'
              rows={top.map((line) => ({
                key: line.databaseId,
                label: <DatabaseName label={databaseLabel(line.databaseId, names)} />,
                value: count(line.computeCalls),
                share: Number(line.computeCalls) / busiest,
              }))}
            />
          </Panel>
        </div>
      </div>
    </ViewBody>
  );
}
