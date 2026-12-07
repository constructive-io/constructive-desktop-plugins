import type { createBillingApi } from '../billing-api';
import { big, formatMoney, planLabel, revenueOverview, revenueTrend, trendMonth } from '../billing-model';
import { useLoad } from '../use-load';
import { Bars, BillingError, BillingState, Panel, Partial, Stat, Table } from './kit';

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

  return (
    <div className='@container flex min-h-0 flex-1 flex-col overflow-auto'>
      {!revenue.complete || !trend.complete ? <Partial /> : null}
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

      {series.length ? (
        <div className='px-3 pb-3'>
          <Panel title='Revenue history' description={`Paid invoices per month, last ${series[0].points.length} months`}>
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
          </Panel>
        </div>
      ) : null}

      <Table head={['Plan', 'Lifecycle', 'Customers', 'Paying', 'MRR']}>
        {revenue.rows.map((row) => (
          <tr key={`${row.planId}-${row.lifecycle}-${row.currency}`}>
            <td className={row.planName ? undefined : 'font-mono text-xs'}>{planLabel(row)}</td>
            <td>{row.lifecycle ?? '—'}</td>
            <td className='tabular-nums'>{count(big(row.customers))}</td>
            <td className='tabular-nums'>{count(big(row.paying))}</td>
            <td className='tabular-nums'>{formatMoney(big(row.mrrMinor), row.currency ?? '')}</td>
          </tr>
        ))}
      </Table>
    </div>
  );
}
