import { PluginEmptyState, PluginErrorState, PluginToolbar, usePluginHost } from '@constructive-desktop/plugin-sdk';
import { Badge } from '@constructive-io/ui/badge';
import { Button } from '@constructive-io/ui/button';
import { nativeSelectClass } from '@constructive-io/ui/workspace-kit';
import { type ReactNode, useEffect, useMemo, useState } from 'react';

import { createBillingApi } from './billing-api';
import { big, formatBytes, formatMoney, paymentReason, revenueOverview, usageByDatabase } from './billing-model';

type Api = ReturnType<typeof createBillingApi>;
type Load<T> = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ready'; value: T };
type Tab = 'revenue' | 'customers' | 'usage';

const TABS: { id: Tab; label: string }[] = [
  { id: 'revenue', label: 'Revenue' },
  { id: 'customers', label: 'Customers' },
  { id: 'usage', label: 'Usage' },
];
const WINDOWS = [7, 30, 90];

function useLoad<T>(read: () => Promise<T>, deps: unknown[]): Load<T> {
  const [load, setLoad] = useState<{ deps: unknown[]; value: Load<T> }>({ deps, value: { state: 'loading' } });
  const current = load.deps.length === deps.length && load.deps.every((dep, index) => dep === deps[index]);
  useEffect(() => {
    let ignore = false;
    read().then(
      (value) => {
        if (!ignore) setLoad({ deps, value: { state: 'ready', value } });
      },
      (error) => {
        const message = error instanceof Error ? error.message : String(error);
        if (!ignore) setLoad({ deps, value: { state: 'error', message } });
      },
    );
    return () => {
      ignore = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return current ? load.value : { state: 'loading' };
}

const count = (value: bigint) => value.toLocaleString('en-US');
const day = (value: string | null | undefined) => (value ? value.slice(0, 10) : '—');

function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className='min-h-0 flex-1 overflow-auto'>
      <table className='w-full text-left text-sm'>
        <thead className='sticky top-0 bg-background text-xs text-muted-foreground'>
          <tr>
            {head.map((label) => (
              <th key={label} className='border-b border-border px-3 py-2 font-medium'>
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className='[&_td]:border-b [&_td]:border-border [&_td]:px-3 [&_td]:py-2'>{children}</tbody>
      </table>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className='rounded-md border border-border p-3'>
      <div className='text-xs text-muted-foreground'>{label}</div>
      <div className='text-lg font-medium tabular-nums'>{value}</div>
    </div>
  );
}

function Partial() {
  return (
    <p role='status' className='border-b border-border px-3 py-2 text-xs text-muted-foreground'>
      There is more data than this screen reads at once, so these rows and totals are partial.
    </p>
  );
}

function Revenue({ api, version }: { api: Api; version: number }) {
  const load = useLoad(() => api.revenue(), [api, version]);
  if (load.state === 'loading') return <PluginEmptyState title='Loading revenue…' />;
  if (load.state === 'error') return <PluginErrorState message={load.message} />;
  const { rows, complete } = load.value;
  if (!rows.length) return <PluginEmptyState title='No customers yet' />;
  const overview = revenueOverview(rows);
  return (
    <>
      {!complete && <Partial />}
      <div className='grid grid-cols-3 gap-3 p-3'>
        <Stat label='Customers' value={count(overview.customers)} />
        <Stat label='Paying' value={count(overview.paying)} />
        {overview.mrr.length ? (
          overview.mrr.map((total) => (
            <Stat key={total.currency} label='Monthly recurring revenue' value={formatMoney(total.mrrMinor, total.currency)} />
          ))
        ) : (
          <Stat label='Monthly recurring revenue' value='0' />
        )}
      </div>
      <Table head={['Plan', 'Lifecycle', 'Customers', 'Paying', 'MRR']}>
        {rows.map((row) => (
          <tr key={`${row.planId}-${row.lifecycle}-${row.currency}`}>
            <td className='font-mono text-xs'>{row.planId ?? 'No plan'}</td>
            <td>{row.lifecycle ?? '—'}</td>
            <td className='tabular-nums'>{count(big(row.customers))}</td>
            <td className='tabular-nums'>{count(big(row.paying))}</td>
            <td className='tabular-nums'>{formatMoney(big(row.mrrMinor), row.currency ?? '')}</td>
          </tr>
        ))}
      </Table>
    </>
  );
}

function Customers({ api, version }: { api: Api; version: number }) {
  const load = useLoad(() => api.customers(), [api, version]);
  if (load.state === 'loading') return <PluginEmptyState title='Loading customers…' />;
  if (load.state === 'error') return <PluginErrorState message={load.message} />;
  if (!load.value.rows.length) return <PluginEmptyState title='No customers yet' />;
  return (
    <>
      {!load.value.complete && <Partial />}
      <Table head={['Customer', 'Plan', 'Lifecycle', 'Since', 'Payment', 'Scheduled change', 'Needs review']}>
        {load.value.rows.map((row) => (
          <tr key={row.entityId}>
            <td className='font-mono text-xs'>{row.entityId}</td>
            <td className='font-mono text-xs'>{row.planId ?? 'No plan'}</td>
            <td>
              {row.lifecycle ?? '—'} {row.live === false && <Badge variant='outline'>Test</Badge>}
            </td>
            <td>{day(row.customerSince)}</td>
            <td>{paymentReason(row.payment) ?? '—'}</td>
            <td>{row.scheduledState ? `${row.scheduledState} on ${day(row.scheduledEffectiveAt)}` : '—'}</td>
            <td>{row.reviewReason ? <Badge variant='destructive'>{row.reviewReason}</Badge> : '—'}</td>
          </tr>
        ))}
      </Table>
    </>
  );
}

function Usage({ api, version, days }: { api: Api; version: number; days: number }) {
  const load = useLoad(() => api.usage(days), [api, version, days]);
  if (load.state === 'loading') return <PluginEmptyState title='Loading usage…' />;
  if (load.state === 'error') return <PluginErrorState message={load.message} />;
  const lines = usageByDatabase(load.value.rows);
  if (!lines.length) return <PluginEmptyState title={`No platform usage in the last ${days} days`} />;
  return (
    <>
      {!load.value.complete && <Partial />}
      <Table head={['Database', 'Compute calls', 'Failed', 'Compute time', 'Inference requests', 'Tokens', 'Storage peak', 'Storage moved', 'Transfer']}>
        {lines.map((line) => (
          <tr key={line.databaseId}>
            <td className='font-mono text-xs'>{line.databaseId || 'Platform'}</td>
            <td className='tabular-nums'>{count(line.computeCalls)}</td>
            <td className='tabular-nums'>{count(line.computeFailed)}</td>
            <td className='tabular-nums'>{count(line.computeMs / 1000n)} s</td>
            <td className='tabular-nums'>{count(line.inferenceRequests)}</td>
            <td className='tabular-nums'>{count(line.inferenceTokens)}</td>
            <td className='tabular-nums'>{formatBytes(line.storagePeakBytes)}</td>
            <td className='tabular-nums'>{formatBytes(line.storageBytesMoved)}</td>
            <td className='tabular-nums'>{formatBytes(line.transferBytes)}</td>
          </tr>
        ))}
      </Table>
    </>
  );
}

export default function PlatformBillingScreen() {
  const host = usePluginHost();
  const api = useMemo(() => createBillingApi(host), [host]);
  const [tab, setTab] = useState<Tab>('revenue');
  const [days, setDays] = useState(30);
  const [version, setVersion] = useState(0);

  return (
    <div className='flex h-full min-h-0 flex-col'>
      <PluginToolbar>
        {TABS.map(({ id, label }) => (
          <Button key={id} size='sm' variant={tab === id ? 'default' : 'ghost'} aria-pressed={tab === id} onClick={() => setTab(id)}>
            {label}
          </Button>
        ))}
        <div className='flex-1' />
        {tab === 'usage' && (
          <select
            aria-label='Usage window'
            className={nativeSelectClass}
            value={days}
            onChange={(event) => setDays(Number(event.target.value))}
          >
            {WINDOWS.map((value) => (
              <option key={value} value={value}>
                Last {value} days
              </option>
            ))}
          </select>
        )}
        <Button size='sm' variant='outline' onClick={() => setVersion((value) => value + 1)}>
          Refresh
        </Button>
      </PluginToolbar>
      {tab === 'revenue' && <Revenue api={api} version={version} />}
      {tab === 'customers' && <Customers api={api} version={version} />}
      {tab === 'usage' && <Usage api={api} version={version} days={days} />}
    </div>
  );
}
