import { Button } from '@constructive-io/ui/button';
import {
  EmptyState,
  Panel as KitPanel,
  StatTile,
  TableSurface,
  tableHeadClass,
} from '@constructive-io/ui/workspace-kit';
import { CircleAlert, CreditCard, LoaderCircle } from 'lucide-react';
import { type ReactNode } from 'react';

import { shortId } from '../billing-model';

export function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <KitPanel>
      <StatTile label={label} value={value} hint={hint} />
    </KitPanel>
  );
}

export function Panel({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <KitPanel title={title} description={description}>
      {children}
    </KitPanel>
  );
}

export function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className='min-h-0 flex-1 px-3 pb-3'>
      <TableSurface minWidth='36rem' className='h-full [&>div>div]:h-full [&>div>div]:overflow-auto'>
        <thead className={`${tableHeadClass} sticky top-0 z-10 bg-muted`}>
          <tr>
            {head.map((label) => (
              <th key={label} scope='col'>
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className='[&_tr]:border-t [&_tr]:border-border [&_tr]:align-middle [&_td]:whitespace-nowrap [&_td]:px-4 [&_td]:py-2.5'>{children}</tbody>
      </TableSurface>
    </div>
  );
}

/** An id that may be a UUID: shortened in the cell, whole in the tooltip. */
export function Id({ value }: { value: string }) {
  return (
    <span title={value} className='font-mono text-xs'>
      {shortId(value)}
    </span>
  );
}

export function BillingState({ title, description, loading = false }: { title: string; description?: string; loading?: boolean }) {
  return (
    <div className='m-auto w-full max-w-md' role='status' aria-busy={loading}>
      <EmptyState icon={loading ? LoaderCircle : CreditCard} title={title} description={description} />
    </div>
  );
}

export function BillingError({ retry }: { retry: () => void }) {
  return (
    <div className='m-auto w-full max-w-md' role='alert'>
      <EmptyState
        icon={CircleAlert}
        title='Billing is unavailable'
        description='We couldn’t load billing data. Check your connection and access, then try again.'
        action={
          <Button size='sm' variant='outline' onClick={retry}>
            Try again
          </Button>
        }
      />
    </div>
  );
}

export function Partial() {
  return (
    <p role='status' className='border-b border-border px-3 py-2 text-xs text-muted-foreground'>
      There is more data than this screen reads at once, so these rows and totals are partial.
    </p>
  );
}

/** Monthly bars for one currency; the latest month is labelled and emphasised. */
export function Bars({ label, points, format }: { label: string; points: { label: string; value: bigint }[]; format: (value: bigint) => string }) {
  const max = points.reduce((highest, point) => (point.value > highest ? point.value : highest), 0n);
  const scale = max > 0n ? Number(max) : 1;
  return (
    <div>
      <div className='mb-1 flex items-baseline justify-between text-xs text-muted-foreground'>
        <span>{label}</span>
        <span className='tabular-nums'>{points.length ? format(points[points.length - 1].value) : '—'}</span>
      </div>
      <div role='img' aria-label={`${label} over ${points.length} months`} className='flex h-24 items-end gap-1'>
        {points.map((point, index) => {
          const height = Math.max(2, (Number(point.value) / scale) * 100);
          const last = index === points.length - 1;
          return (
            <div key={point.label} className='relative flex h-full flex-1 items-end' title={`${point.label}: ${format(point.value)}`}>
              <span
                className={last ? 'w-full rounded-t-sm bg-primary/80' : 'w-full rounded-t-sm bg-foreground/20'}
                style={{ height: `${height}%` }}
              />
            </div>
          );
        })}
      </div>
      {points.length ? (
        <div className='mt-1 flex justify-between text-[11px] text-muted-foreground tabular-nums'>
          <span>{points[0].label}</span>
          {points.length > 1 ? <span>{points[points.length - 1].label}</span> : null}
        </div>
      ) : null}
    </div>
  );
}

/** A horizontal share bar plus its legend, for lifecycle or any count mix. */
export function ShareBar({ parts }: { parts: { label: string; count: number; className: string }[] }) {
  const total = parts.reduce((sum, part) => sum + part.count, 0);
  return (
    <div>
      <div aria-hidden='true' className='flex h-2 gap-px overflow-hidden rounded-full bg-foreground/10'>
        {parts.map((part) => (
          <span key={part.label} className={part.className} style={{ width: `${total ? (part.count / total) * 100 : 0}%` }} />
        ))}
      </div>
      <ul className='mt-3 flex flex-col gap-1.5 text-sm'>
        {parts.map((part) => (
          <li key={part.label} className='flex items-center gap-2'>
            <span aria-hidden='true' className={`size-2 rounded-sm ${part.className}`} />
            <span className='flex-1 capitalize'>{part.label}</span>
            <span className='text-muted-foreground tabular-nums'>{part.count.toLocaleString('en-US')}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
