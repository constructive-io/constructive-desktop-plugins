import { Panel, SectionHeading } from '@constructive-io/ui/workspace-kit';
import { CreditCard, ReceiptText, Users, Wallet } from 'lucide-react';

import type { createBillingApi } from '../billing-api';
import { big, formatMoney, planLabel, revenueOverview, revenueTrend, trendMonth } from '../billing-model';
import { useLoad } from '../use-load';
import { Bars, BillingError, BillingState, enter, LifecycleBadge, numericCell, Partial, rowClass, type StatItem, Stats, Table, ViewBody } from './kit';

type Api = ReturnType<typeof createBillingApi>;

const count = (value: bigint) => value.toLocaleString('en-US');

export function Revenue({ api, version, retry }: { api: Api; version: number; retry: () => void }) {
  const load = useLoad(async () => {
    const [revenue, trend] = await Promise.all([api.revenue(), api.trend()]);
    return { revenue, trend };
  }, [api, version]);

  if (load.state === 'loading') return <BillingState loading title='Loading revenue…' description='Preparing your customer and revenue overview.' />;
  if (load.state === 'error') return <BillingError retry={retry} />;

  const { revenue, trend } = load.value;
  if (!revenue.rows.length) return <BillingState title='No customers yet' description='Customer counts and recurring revenue appear here when billing activity begins.' />;

  const overview = revenueOverview(revenue.rows);
  const series = revenueTrend(trend.rows);
  const several = overview.mrr.length > 1;

  const stats: StatItem[] = [
    ...(overview.mrr.length
      ? overview.mrr.map((total) => ({ icon: Wallet, label: several ? `Monthly recurring, ${total.currency.toUpperCase()}` : 'Monthly recurring', value: formatMoney(total.mrrMinor, total.currency) }))
      : [{ icon: Wallet, label: 'Monthly recurring', value: '—', hint: 'No paid plans yet' }]),
    ...series.map((trendSeries) => {
      const latest = trendSeries.points[trendSeries.points.length - 1];
      return { icon: ReceiptText, label: several ? `Paid, ${trendSeries.currency.toUpperCase()}` : 'Paid invoices', value: formatMoney(latest.amountMinor, trendSeries.currency), hint: `In ${trendMonth(latest.month)}` };
    }),
    { icon: Users, label: 'Customers', value: count(overview.customers) },
    { icon: CreditCard, label: 'Paying', value: count(overview.paying), hint: overview.customers ? `${Math.round((Number(overview.paying) / Number(overview.customers)) * 100)}% of customers` : undefined },
  ];

  return (
    <ViewBody>
      {!revenue.complete || !trend.complete ? <Partial /> : null}
      <Stats items={stats} />

      {series.length ? (
        <Panel {...enter(1)} title='Paid invoices per month' description={`Last ${series[0].points.length} months`}>
          <div className='flex flex-col gap-4'>
            {series.map((trendSeries) => (
              <div key={trendSeries.currency}>
                {several ? <p className='text-xs text-muted-foreground'>{trendSeries.currency.toUpperCase()}</p> : null}
                <Bars
                  label={`Paid invoices in ${trendSeries.currency.toUpperCase()}`}
                  points={trendSeries.points.map((point) => ({ label: trendMonth(point.month), value: point.amountMinor }))}
                  format={(value) => formatMoney(value, trendSeries.currency)}
                />
              </div>
            ))}
          </div>
        </Panel>
      ) : null}

      <section {...enter(2, 'flex flex-col gap-2')}>
        <SectionHeading title='By plan' description='Customers, paying customers and monthly recurring revenue for each plan and lifecycle.' />
        <Table
          minWidth='30rem'
          head={[{ label: 'Plan' }, { label: 'Lifecycle' }, { label: 'MRR', numeric: true }, { label: 'Customers', numeric: true }, { label: 'Paying', numeric: true }]}
        >
          {revenue.rows.map((row) => (
            <tr key={`${row.planId}-${row.lifecycle}-${row.currency}`} className={rowClass}>
              <td className={row.planName ? 'font-medium' : 'font-mono text-xs'}>{planLabel(row)}</td>
              <td>
                <LifecycleBadge lifecycle={row.lifecycle} />
              </td>
              <td className={numericCell}>{row.currency ? formatMoney(big(row.mrrMinor), row.currency) : '—'}</td>
              <td className={numericCell}>{count(big(row.customers))}</td>
              <td className={numericCell}>{count(big(row.paying))}</td>
            </tr>
          ))}
        </Table>
      </section>
    </ViewBody>
  );
}
