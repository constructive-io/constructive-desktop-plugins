import { Button } from '@constructive-io/ui/button';
import {
  Bezel,
  EmptyState,
  enterClass,
  StatTile,
  staggerStyle,
  TableSurface,
  tableHeadClass,
  tableRowClass,
  ToneBadge,
  type Tone,
} from '@constructive-io/ui/workspace-kit';
import { CircleAlert, CreditCard, Info, LoaderCircle, type LucideIcon } from 'lucide-react';
import { type ReactNode } from 'react';

import { shortId } from '../billing-model';

/** The scrolling column every view sits in: one width cap, one rhythm. */
export function ViewBody({ children }: { children: ReactNode }) {
  return (
    <div className='@container/view min-h-0 flex-1 overflow-y-auto'>
      <div className='mx-auto flex w-full max-w-6xl flex-col gap-3 p-3 @3xl/view:gap-4 @3xl/view:p-4'>{children}</div>
    </div>
  );
}

export type StatItem = { label: string; value: string; hint?: string; icon: LucideIcon };

/** A view's headline figures in one bezel: two across in a narrow pane, four in a wide one. */
export function Stats({ items }: { items: StatItem[] }) {
  return (
    <Bezel className={enterClass} innerClassName='grid grid-cols-2 gap-x-6 gap-y-4 p-4 @2xl/view:grid-cols-4'>
      {items.map((item) => (
        <StatTile key={item.label} icon={item.icon} label={item.label} value={item.value} hint={item.hint} />
      ))}
    </Bezel>
  );
}

/** Rise-in props for the block at `index` in a view. */
export function enter(index: number, className?: string) {
  return { className: className ? `${enterClass} ${className}` : enterClass, style: staggerStyle(index) };
}

export function Table({ head, minWidth = '36rem', children }: { head: { label: string; numeric?: boolean }[]; minWidth?: string; children: ReactNode }) {
  return (
    <TableSurface minWidth={minWidth}>
      <thead className={tableHeadClass}>
        <tr>
          {head.map(({ label, numeric }) => (
            <th key={label} scope='col' className={numeric ? 'whitespace-nowrap text-end' : 'whitespace-nowrap'}>
              {label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody className='[&_td]:whitespace-nowrap'>{children}</tbody>
    </TableSurface>
  );
}

export const rowClass = tableRowClass;
export const numericCell = 'text-end tabular-nums';

/** A database: its name when the directory has one, else its id, shortened, in mono. */
export function DatabaseName({ label, className }: { label: string; className?: string }) {
  const id = shortId(label);
  return id === label ? (
    <span title={label} className={`min-w-0 truncate ${className ?? ''}`}>
      {label}
    </span>
  ) : (
    <span title={label} className={`min-w-0 truncate font-mono text-xs text-muted-foreground ${className ?? ''}`}>
      {id}
    </span>
  );
}

/** An id that may be a UUID: shortened in place, whole in the tooltip. */
export function Id({ value, className }: { value: string; className?: string }) {
  return (
    <span title={value} className={`font-mono text-xs ${className ?? ''}`}>
      {shortId(value)}
    </span>
  );
}

const LIFECYCLE_TONES: Record<string, Tone> = {
  active: 'success',
  checkout_pending: 'info',
  grace: 'warning',
  review_required: 'violet',
  suspended: 'danger',
};

/** Colour for a lifecycle's share of the customer bar, matching its badge tone. */
export const LIFECYCLE_FILL: Record<string, string> = {
  active: 'bg-success/70',
  checkout_pending: 'bg-info/70',
  grace: 'bg-warning/80',
  review_required: 'bg-chart-3/80',
  suspended: 'bg-destructive/70',
};

export function lifecycleTone(lifecycle: string | null | undefined): Tone {
  return LIFECYCLE_TONES[(lifecycle ?? '').toLowerCase()] ?? 'neutral';
}

export function humanize(value: string): string {
  const text = value.replace(/_/g, ' ').trim();
  return text ? text[0].toUpperCase() + text.slice(1) : text;
}

export function LifecycleBadge({ lifecycle }: { lifecycle: string | null | undefined }) {
  if (!lifecycle) return <span className='text-muted-foreground'>—</span>;
  return <ToneBadge tone={lifecycleTone(lifecycle)}>{humanize(lifecycle)}</ToneBadge>;
}

export function BillingState({ title, description, loading = false }: { title: string; description?: string; loading?: boolean }) {
  return (
    <div className='m-auto w-full max-w-md' role='status' aria-busy={loading}>
      <EmptyState
        icon={loading ? LoaderCircle : CreditCard}
        title={title}
        description={description}
        className={loading ? '[&>span:first-child>svg]:animate-spin motion-reduce:[&>span:first-child>svg]:animate-none' : undefined}
      />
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

/** A quiet one-line note inside a view: partial data, how rollups work. */
export function Note({ children, role }: { children: ReactNode; role?: 'status' }) {
  return (
    <p role={role} className='flex items-start gap-2 rounded-lg bg-muted/60 px-3 py-2 text-xs text-muted-foreground'>
      <Info aria-hidden='true' className='mt-px size-3.5 shrink-0' />
      <span className='min-w-0'>{children}</span>
    </p>
  );
}

export function Partial() {
  return <Note role='status'>There is more data than this screen reads at once, so these rows and totals are partial.</Note>;
}

/** Monthly bars for one currency: earlier months quiet, the latest in the accent with its value above. */
export function Bars({ label, points, format }: { label: string; points: { label: string; value: bigint }[]; format: (value: bigint) => string }) {
  const max = points.reduce((highest, point) => (point.value > highest ? point.value : highest), 0n);
  const scale = max > 0n ? Number(max) : 1;
  const last = points[points.length - 1];
  return (
    <figure className='m-0'>
      <div
        role='img'
        aria-label={`${label}: ${points.length} months${last ? `, latest ${format(last.value)}` : ''}`}
        className='flex h-28 items-end gap-1.5 pt-5'
      >
        {points.map((point, index) => {
          const share = (Number(point.value) / scale) * 100;
          const latest = index === points.length - 1;
          return (
            <div key={point.label} className='relative flex h-full min-w-0 flex-1 items-end' title={`${point.label}: ${format(point.value)}`}>
              <span
                className={latest ? 'w-full rounded-[4px] bg-primary/80' : 'w-full rounded-[4px] bg-foreground/[0.12]'}
                style={{ height: `${Math.max(4, share)}%` }}
              />
              {latest ? (
                <span
                  className='absolute end-0 whitespace-nowrap text-[0.6875rem] font-medium text-foreground tabular-nums'
                  style={{ bottom: `calc(${Math.max(4, share)}% + 4px)` }}
                >
                  {format(point.value)}
                </span>
              ) : null}
            </div>
          );
        })}
      </div>
      {points.length ? (
        <figcaption className='mt-1.5 flex justify-between text-[0.6875rem] text-subtle-foreground tabular-nums'>
          <span>{points[0].label}</span>
          {points.length > 1 ? <span>{last.label}</span> : null}
        </figcaption>
      ) : null}
    </figure>
  );
}

/** A horizontal share bar plus its legend, for lifecycle or any count mix. */
export function ShareBar({ parts }: { parts: { key: string; label: string; count: number; className: string }[] }) {
  const total = parts.reduce((sum, part) => sum + part.count, 0);
  return (
    <div>
      <div aria-hidden='true' className='flex h-2 gap-px overflow-hidden rounded-full bg-foreground/[0.07]'>
        {parts.map((part) => (
          <span key={part.key} className={part.className} style={{ width: `${total ? (part.count / total) * 100 : 0}%` }} />
        ))}
      </div>
      <ul className='mt-3 flex flex-col gap-1.5 text-[0.8125rem]'>
        {parts.map((part) => (
          <li key={part.key} className='flex items-center gap-2'>
            <span aria-hidden='true' className={`size-2 shrink-0 rounded-[3px] ${part.className}`} />
            <span className='min-w-0 flex-1 truncate'>{part.label}</span>
            <span className='text-muted-foreground tabular-nums'>{part.count.toLocaleString('en-US')}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Ranked rows with a thin bar under each, its length the row's share of the largest. */
export function RankedList({ rows, empty }: { rows: { key: string; label: ReactNode; value: string; share: number; extra?: ReactNode }[]; empty: string }) {
  if (!rows.length) return <p className='text-[0.8125rem] text-muted-foreground'>{empty}</p>;
  return (
    <ul className='flex flex-col gap-2.5 text-[0.8125rem]'>
      {rows.map((row) => (
        <li key={row.key} className='flex flex-col gap-1'>
          <div className='flex min-w-0 items-baseline gap-2'>
            <span className='flex min-w-0 flex-1'>{row.label}</span>
            {row.extra}
            <span className='shrink-0 text-muted-foreground tabular-nums'>{row.value}</span>
          </div>
          <span aria-hidden='true' className='h-1 overflow-hidden rounded-full bg-foreground/[0.06]'>
            <span className='block h-full rounded-full bg-foreground/25' style={{ width: `${Math.max(2, row.share * 100)}%` }} />
          </span>
        </li>
      ))}
    </ul>
  );
}
