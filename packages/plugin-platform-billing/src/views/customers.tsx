import { Badge } from '@constructive-io/ui/badge';
import { Input } from '@constructive-io/ui/input';
import { nativeSelectClass } from '@constructive-io/ui/workspace-kit';
import { useMemo, useState } from 'react';

import type { createBillingApi } from '../billing-api';
import { paymentReason, planLabel, scheduledChange } from '../billing-model';
import { useLoad } from '../use-load';
import { BillingError, BillingState, Id, Partial, Table } from './kit';

type Api = ReturnType<typeof createBillingApi>;

const day = (value: string | null | undefined) => (value ? value.slice(0, 10) : '—');

export function Customers({ api, version, retry }: { api: Api; version: number; retry: () => void }) {
  const load = useLoad(() => api.customers(), [api, version]);
  const [query, setQuery] = useState('');
  const [lifecycle, setLifecycle] = useState('all');

  const lifecycles = useMemo(() => {
    if (load.state !== 'ready') return [];
    return [...new Set(load.value.rows.map((row) => row.lifecycle?.toLowerCase()).filter(Boolean))].sort();
  }, [load]);

  if (load.state === 'loading') return <BillingState loading title='Loading customers…' description='Fetching plans and payment status.' />;
  if (load.state === 'error') return <BillingError retry={retry} />;
  if (!load.value.rows.length) return <BillingState title='No customers yet' description='Customers and their plans will appear here once they’re available.' />;

  const needle = query.trim().toLowerCase();
  const rows = load.value.rows.filter((row) => {
    if (lifecycle !== 'all' && (row.lifecycle ?? '').toLowerCase() !== lifecycle) return false;
    if (!needle) return true;
    return [row.entityId, row.externalCustomerId, row.planId, row.planName].some((value) => value?.toLowerCase().includes(needle));
  });

  return (
    <div className='flex min-h-0 flex-1 flex-col'>
      {!load.value.complete ? <Partial /> : null}
      <div className='flex flex-wrap items-center gap-2 border-b border-border px-3 py-2'>
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder='Search entity, provider customer, or plan ID'
          aria-label='Search customers'
          className='h-8 max-w-sm'
        />
        <select
          aria-label='Lifecycle filter'
          className={nativeSelectClass}
          value={lifecycle}
          onChange={(event) => setLifecycle(event.target.value)}
        >
          <option value='all'>All lifecycles</option>
          {lifecycles.map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </select>
        <span className='text-xs text-muted-foreground tabular-nums'>
          {rows.length} of {load.value.rows.length}
        </span>
      </div>
      {rows.length ? (
        <Table head={['Customer', 'Provider ID', 'Plan', 'Lifecycle', 'Since', 'Payment', 'Scheduled change', 'Needs review']}>
          {rows.map((row) => (
            <tr key={row.entityId}>
              <td>
                <Id value={row.entityId} />
              </td>
              <td className='font-mono text-xs'>{row.externalCustomerId ?? '—'}</td>
              <td className={row.planName ? undefined : 'font-mono text-xs'}>{planLabel(row)}</td>
              <td>
                {row.lifecycle ?? '—'} {row.live === false && <Badge variant='outline'>Test</Badge>}
              </td>
              <td>{day(row.customerSince)}</td>
              <td>{paymentReason(row.payment) ?? '—'}</td>
              <td>{scheduledChange(row)}</td>
              <td>{row.reviewReason ? <Badge variant='destructive'>{row.reviewReason}</Badge> : '—'}</td>
            </tr>
          ))}
        </Table>
      ) : (
        <BillingState title='No customers match this filter' />
      )}
    </div>
  );
}
