import { FilterGroup, Panel, SearchField, ToneBadge } from '@constructive-io/ui/workspace-kit';
import { CalendarClock, CircleAlert, ShieldAlert } from 'lucide-react';
import { type ReactNode, useMemo, useState } from 'react';

import type { createBillingApi } from '../billing-api';
import { paymentReason, planLabel, reviewReasonText, scheduledChange } from '../billing-model';
import { useLoad } from '../use-load';
import { BillingError, BillingState, enter, humanize, Id, LifecycleBadge, Partial, ViewBody } from './kit';

type Api = ReturnType<typeof createBillingApi>;
type Row = Awaited<ReturnType<Api['customers']>>['rows'][number];

const day = (value: string | null | undefined) => (value ? value.slice(0, 10) : '—');

/** Customers a person has to act on come first: payment trouble, then review, then pending changes. */
function urgency(row: Row): number {
  const lifecycle = (row.lifecycle ?? '').toLowerCase();
  if (row.payment?.pastDueSince || lifecycle === 'grace' || lifecycle === 'suspended') return 0;
  if (row.reviewReason) return 1;
  if (row.cancelAt || row.scheduledState) return 2;
  return 3;
}

function Detail({ icon: Icon, className, children }: { icon: typeof CircleAlert; className: string; children: ReactNode }) {
  return (
    <span className={`flex items-start gap-1.5 text-xs ${className}`}>
      <Icon aria-hidden='true' className='mt-0.5 size-3 shrink-0' />
      <span className='min-w-0 text-pretty'>{children}</span>
    </span>
  );
}

function CustomerRow({ row }: { row: Row }) {
  const payment = paymentReason(row.payment);
  const change = scheduledChange(row);
  return (
    <li className='flex flex-col gap-1 border-t border-border px-4 py-3 first:border-t-0'>
      <div className='flex min-w-0 items-center gap-2'>
        <span className='min-w-0 flex-1 truncate font-mono text-xs text-foreground' title={row.externalCustomerId ?? row.entityId}>
          {row.externalCustomerId ?? <Id value={row.entityId} />}
        </span>
        {row.live === false ? <ToneBadge tone='neutral'>Test</ToneBadge> : null}
        <span className={row.planName ? 'shrink-0 text-[0.8125rem] font-medium' : 'shrink-0 font-mono text-xs'}>{planLabel(row)}</span>
        <LifecycleBadge lifecycle={row.lifecycle} />
      </div>
      <div className='flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground'>
        <Id value={row.entityId} className='text-muted-foreground' />
        <span aria-hidden='true'>·</span>
        <span className='tabular-nums'>Customer since {day(row.customerSince)}</span>
      </div>
      {payment ? <Detail icon={CircleAlert} className='text-[color-mix(in_oklab,var(--destructive),var(--foreground)_30%)]'>{payment}</Detail> : null}
      {change !== '—' ? <Detail icon={CalendarClock} className='text-muted-foreground'>{humanize(change)}</Detail> : null}
      {row.reviewReason ? (
        <Detail icon={ShieldAlert} className='text-[color-mix(in_oklab,var(--chart-3),var(--foreground)_30%)]'>
          Needs review: {reviewReasonText(row.reviewReason)}
        </Detail>
      ) : null}
    </li>
  );
}

export function Customers({ api, version, retry }: { api: Api; version: number; retry: () => void }) {
  const load = useLoad(() => api.customers(), [api, version]);
  const [query, setQuery] = useState('');
  const [lifecycle, setLifecycle] = useState('all');

  const lifecycles = useMemo(() => {
    if (load.state !== 'ready') return [];
    const counts = new Map<string, number>();
    for (const row of load.value.rows) {
      const value = row.lifecycle?.toLowerCase();
      if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
    }
    return [...counts].sort(([a], [b]) => a.localeCompare(b));
  }, [load]);

  if (load.state === 'loading') return <BillingState loading title='Loading customers…' description='Fetching plans and payment status.' />;
  if (load.state === 'error') return <BillingError retry={retry} />;
  if (!load.value.rows.length) return <BillingState title='No customers yet' description='Customers and their plans will appear here once they’re available.' />;

  const needle = query.trim().toLowerCase();
  const rows = load.value.rows
    .filter((row) => {
      if (lifecycle !== 'all' && (row.lifecycle ?? '').toLowerCase() !== lifecycle) return false;
      if (!needle) return true;
      return [row.entityId, row.externalCustomerId, row.planId, row.planName].some((value) => value?.toLowerCase().includes(needle));
    })
    .map((row, index) => ({ row, index }))
    .sort((a, b) => urgency(a.row) - urgency(b.row) || a.index - b.index)
    .map(({ row }) => row);

  return (
    <ViewBody>
      {!load.value.complete ? <Partial /> : null}
      <div className='flex flex-wrap items-center gap-2'>
        <SearchField
          className='min-w-48 max-w-md flex-1 basis-64'
          label='Search customers'
          placeholder='Search customer, provider id or plan'
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          trailing={
            <span className='shrink-0 text-xs text-subtle-foreground tabular-nums'>
              {rows.length} of {load.value.rows.length}
            </span>
          }
        />
        <FilterGroup
          label='Lifecycle'
          rootClassName='max-w-full'
          value={lifecycle}
          onChange={setLifecycle}
          options={[
            { value: 'all', label: 'All', count: load.value.rows.length },
            ...lifecycles.map(([value, total]) => ({ value, label: humanize(value), count: total })),
          ]}
        />
      </div>
      {rows.length ? (
        <Panel {...enter(1)} aria-label='Customers' bodyClassName='p-0'>
          <ul>
            {rows.map((row) => (
              <CustomerRow key={row.entityId} row={row} />
            ))}
          </ul>
        </Panel>
      ) : (
        <BillingState title='No customers match this filter' />
      )}
    </ViewBody>
  );
}
