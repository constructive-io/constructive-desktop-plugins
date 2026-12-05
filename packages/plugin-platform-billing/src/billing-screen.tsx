import { PluginToolbar, usePluginHost } from '@constructive-desktop/plugin-sdk';
import { Badge } from '@constructive-io/ui/badge';
import { Button } from '@constructive-io/ui/button';
import {
  EmptyState,
  Panel,
  StatTile,
  TableSurface,
  nativeSelectClass,
  tableHeadClass,
} from '@constructive-io/ui/workspace-kit';
import { CircleAlert, CreditCard, LoaderCircle } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useState } from 'react';

import { createBillingApi } from './billing-api';
import {
  big,
  formatBytes,
  formatMoney,
  paymentReason,
  planLabel,
  revenueOverview,
  usageByDatabase,
} from './billing-model';

type Api = ReturnType<typeof createBillingApi>;
type Load<T> =
  | { state: 'loading' }
  | { state: 'error'; message: string }
  | { state: 'ready'; value: T };
type Tab = 'revenue' | 'customers' | 'usage';

const TABS: { id: Tab; label: string }[] = [
  { id: 'revenue', label: 'Revenue' },
  { id: 'customers', label: 'Customers' },
  { id: 'usage', label: 'Usage' },
];
const WINDOWS = [7, 30, 90];

function useLoad<T>(read: () => Promise<T>, deps: unknown[]): Load<T> {
  const [load, setLoad] = useState<{ deps: unknown[]; value: Load<T> }>({
    deps,
    value: { state: 'loading' },
  });
  const current =
    load.deps.length === deps.length &&
    load.deps.every((dep, index) => dep === deps[index]);
  useEffect(() => {
    let ignore = false;
    read().then(
      (value) => {
        if (!ignore) setLoad({ deps, value: { state: 'ready', value } });
      },
      (error) => {
        const message = error instanceof Error ? error.message : String(error);
        if (!ignore) setLoad({ deps, value: { state: 'error', message } });
      }
    );
    return () => {
      ignore = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return current ? load.value : { state: 'loading' };
}

const count = (value: bigint) => value.toLocaleString('en-US');
const day = (value: string | null | undefined) =>
  value ? value.slice(0, 10) : '—';

function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="min-h-0 flex-1 px-3 pb-3">
      <TableSurface minWidth="36rem" className="h-full [&>div>div]:h-full [&>div>div]:overflow-auto">
        <thead className={`${tableHeadClass} sticky top-0 z-10 bg-muted`}>
          <tr>
            {head.map((label) => (
              <th key={label} scope="col">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="[&_tr]:border-t [&_tr]:border-border [&_tr]:align-middle [&_td]:px-4 [&_td]:py-2.5">
          {children}
        </tbody>
      </TableSurface>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <Panel>
      <StatTile label={label} value={value} />
    </Panel>
  );
}

function BillingState({
  title,
  description,
  loading = false,
  error = false,
}: {
  title: string;
  description?: string;
  loading?: boolean;
  error?: boolean;
}) {
  return (
    <div
      className="m-auto w-full max-w-md"
      role={error ? 'alert' : 'status'}
      aria-busy={loading}
    >
      <EmptyState
        icon={loading ? LoaderCircle : error ? CircleAlert : CreditCard}
        title={title}
        description={description}
      />
    </div>
  );
}

function BillingError({ retry }: { retry: () => void }) {
  return (
    <div className="m-auto w-full max-w-md" role="alert">
      <EmptyState
        icon={CircleAlert}
        title="Billing is unavailable"
        description="We couldn’t load billing data. Check your connection and access, then try again."
        action={
          <Button size="sm" variant="outline" onClick={retry}>
            Try again
          </Button>
        }
      />
    </div>
  );
}

function Partial() {
  return (
    <p
      role="status"
      className="border-b border-border px-3 py-2 text-xs text-muted-foreground"
    >
      There is more data than this screen reads at once, so these rows and
      totals are partial.
    </p>
  );
}

function Revenue({
  api,
  version,
  retry,
}: {
  api: Api;
  version: number;
  retry: () => void;
}) {
  const load = useLoad(() => api.revenue(), [api, version]);
  if (load.state === 'loading')
    return (
      <BillingState
        loading
        title="Loading revenue…"
        description="Preparing your customer and revenue overview."
      />
    );
  if (load.state === 'error') return <BillingError retry={retry} />;
  const { rows, complete } = load.value;
  if (!rows.length)
    return (
      <BillingState
        title="No customers yet"
        description="Customer counts and recurring revenue appear here when billing activity begins."
      />
    );
  const overview = revenueOverview(rows);
  return (
    <>
      {!complete && <Partial />}
      <div className="grid grid-cols-3 gap-3 p-3">
        <Stat label="Customers" value={count(overview.customers)} />
        <Stat label="Paying" value={count(overview.paying)} />
        {overview.mrr.length ? (
          overview.mrr.map((total) => (
            <Stat
              key={total.currency}
              label="Monthly recurring revenue"
              value={formatMoney(total.mrrMinor, total.currency)}
            />
          ))
        ) : (
          <Stat label="Monthly recurring revenue" value="0" />
        )}
      </div>
      <Table head={['Plan', 'Lifecycle', 'Customers', 'Paying', 'MRR']}>
        {rows.map((row) => (
          <tr key={`${row.planId}-${row.lifecycle}-${row.currency}`}>
            <td>{planLabel(row)}</td>
            <td>{row.lifecycle ?? '—'}</td>
            <td className="tabular-nums">{count(big(row.customers))}</td>
            <td className="tabular-nums">{count(big(row.paying))}</td>
            <td className="tabular-nums">
              {formatMoney(big(row.mrrMinor), row.currency ?? '')}
            </td>
          </tr>
        ))}
      </Table>
    </>
  );
}

function Customers({
  api,
  version,
  retry,
}: {
  api: Api;
  version: number;
  retry: () => void;
}) {
  const load = useLoad(() => api.customers(), [api, version]);
  if (load.state === 'loading')
    return (
      <BillingState
        loading
        title="Loading customers…"
        description="Fetching plans and payment status."
      />
    );
  if (load.state === 'error') return <BillingError retry={retry} />;
  if (!load.value.rows.length)
    return (
      <BillingState
        title="No customers yet"
        description="Customers and their plans will appear here once they’re available."
      />
    );
  return (
    <>
      {!load.value.complete && <Partial />}
      <Table
        head={[
          'Customer',
          'Plan',
          'Lifecycle',
          'Since',
          'Payment',
          'Scheduled change',
          'Needs review',
        ]}
      >
        {load.value.rows.map((row) => (
          <tr key={row.entityId}>
            <td className="font-mono text-xs">{row.entityId}</td>
            <td>{planLabel(row)}</td>
            <td>
              {row.lifecycle ?? '—'}{' '}
              {row.live === false && <Badge variant="outline">Test</Badge>}
            </td>
            <td>{day(row.customerSince)}</td>
            <td>{paymentReason(row.payment) ?? '—'}</td>
            <td>
              {row.scheduledState
                ? `${row.scheduledState} on ${day(row.scheduledEffectiveAt)}`
                : '—'}
            </td>
            <td>
              {row.reviewReason ? (
                <Badge variant="destructive">{row.reviewReason}</Badge>
              ) : (
                '—'
              )}
            </td>
          </tr>
        ))}
      </Table>
    </>
  );
}

function Usage({
  api,
  version,
  days,
  retry,
}: {
  api: Api;
  version: number;
  days: number;
  retry: () => void;
}) {
  const load = useLoad(() => api.usage(days), [api, version, days]);
  if (load.state === 'loading')
    return (
      <BillingState
        loading
        title="Loading usage…"
        description="Gathering compute, storage, and transfer totals."
      />
    );
  if (load.state === 'error') return <BillingError retry={retry} />;
  const lines = usageByDatabase(load.value.rows);
  if (!lines.length)
    return (
      <BillingState
        title={`No usage in the last ${days} days`}
        description="Try a longer date range, or return after your apps have activity."
      />
    );
  return (
    <>
      {!load.value.complete && <Partial />}
      <Table
        head={[
          'Database',
          'Compute calls',
          'Failed',
          'Compute time',
          'Inference requests',
          'Tokens',
          'Storage peak',
          'Storage moved',
          'Transfer',
        ]}
      >
        {lines.map((line) => (
          <tr key={line.databaseId}>
            <td className="font-mono text-xs">
              {line.databaseId || 'Platform'}
            </td>
            <td className="tabular-nums">{count(line.computeCalls)}</td>
            <td className="tabular-nums">{count(line.computeFailed)}</td>
            <td className="tabular-nums">{count(line.computeMs / 1000n)} s</td>
            <td className="tabular-nums">{count(line.inferenceRequests)}</td>
            <td className="tabular-nums">{count(line.inferenceTokens)}</td>
            <td className="tabular-nums">
              {formatBytes(line.storagePeakBytes)}
            </td>
            <td className="tabular-nums">
              {formatBytes(line.storageBytesMoved)}
            </td>
            <td className="tabular-nums">{formatBytes(line.transferBytes)}</td>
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
  const retry = () => setVersion((value) => value + 1);

  return (
    <div className="flex h-full min-h-0 flex-col bg-muted/20">
      <PluginToolbar>
        {TABS.map(({ id, label }) => (
          <Button
            key={id}
            size="sm"
            variant={tab === id ? 'default' : 'ghost'}
            aria-pressed={tab === id}
            onClick={() => setTab(id)}
          >
            {label}
          </Button>
        ))}
        <div className="flex-1" />
        {tab === 'usage' && (
          <select
            aria-label="Usage window"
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
        <Button
          size="sm"
          variant="outline"
          onClick={() => setVersion((value) => value + 1)}
        >
          Refresh
        </Button>
      </PluginToolbar>
      {tab === 'revenue' && (
        <Revenue api={api} version={version} retry={retry} />
      )}
      {tab === 'customers' && (
        <Customers api={api} version={version} retry={retry} />
      )}
      {tab === 'usage' && (
        <Usage api={api} version={version} days={days} retry={retry} />
      )}
    </div>
  );
}
