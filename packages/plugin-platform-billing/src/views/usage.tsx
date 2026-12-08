import { Panel, SectionHeading } from '@constructive-io/ui/workspace-kit';
import { Activity, ArrowDownUp, HardDrive, Sparkles } from 'lucide-react';

import type { createBillingApi } from '../billing-api';
import { databaseLabel, formatBytes, topModels, topTasks, transferMegabytes, usageByDatabase, usageTotals } from '../billing-model';
import type { PlatformDatabase, createPlatformApi } from '../platform-api';
import { useLoad } from '../use-load';
import { BillingError, BillingState, DatabaseName, enter, Note, numericCell, Partial, RankedList, rowClass, Stats, Table, ViewBody } from './kit';

type Api = ReturnType<typeof createBillingApi>;
type PlatformApi = ReturnType<typeof createPlatformApi>;

const count = (value: bigint) => value.toLocaleString('en-US');
const seconds = (ms: bigint) => `${count(ms / 1000n)} s`;

export function Usage({ api, platformApi, version, retry, days }: { api: Api; platformApi: PlatformApi; version: number; retry: () => void; days: number }) {
  const load = useLoad(async () => {
    const directories = platformApi.databases().then(
      (value) => ({ ...value, failed: false }),
      () => ({ rows: [] as PlatformDatabase[], complete: true, failed: true }),
    );
    const [usage, databases] = await Promise.all([api.usage(days), directories]);
    return { usage, databases };
  }, [api, platformApi, version, days]);

  if (load.state === 'loading') return <BillingState loading title='Loading usage…' description='Gathering compute, inference and storage totals.' />;
  if (load.state === 'error') return <BillingError retry={retry} />;

  const { usage, databases } = load.value;
  const lines = usageByDatabase(usage.rows);
  if (!lines.length) return <BillingState title={`No usage in the last ${days} days`} description='Try a longer date range, or return after your apps have activity.' />;

  const totals = usageTotals(lines);
  const tasks = topTasks(usage.rows.compute);
  const models = topModels(usage.rows.inference);
  const names = new Map(databases.rows.map((database) => [database.id, database.name || database.label || database.id]));
  const busiestTask = tasks.length ? Number(tasks[0].calls) || 1 : 1;
  const busiestModel = models.length ? Number(models[0].tokens) || 1 : 1;

  return (
    <ViewBody>
      {!usage.complete ? <Partial /> : null}
      <Stats
        items={[
          { icon: Activity, label: 'Compute calls', value: count(totals.computeCalls), hint: `${count(totals.computeFailed)} failed · ${seconds(totals.computeMs)}` },
          { icon: Sparkles, label: 'Inference tokens', value: count(totals.inferenceTokens), hint: `${count(totals.inferenceRequests)} requests` },
          { icon: HardDrive, label: 'Storage held', value: formatBytes(totals.storagePeakBytes), hint: 'Largest day, all databases' },
          { icon: ArrowDownUp, label: 'Transfer', value: `${count(transferMegabytes(usage.transfer))} MB`, hint: 'Static site egress, whole MiB' },
        ]}
      />
      <Note>Usage is rolled up once a day for the day before, so today&apos;s usage appears tomorrow.</Note>

      <section {...enter(1, 'flex flex-col gap-2')}>
        <SectionHeading
          title='By database'
          description={databases.failed ? 'Database names are unavailable, so rows show ids.' : `Last ${days} days, busiest first.`}
        />
        <Table
          minWidth='40rem'
          head={[
            { label: 'Database' },
            { label: 'Compute calls', numeric: true },
            { label: 'Failed', numeric: true },
            { label: 'Compute time', numeric: true },
            { label: 'Requests', numeric: true },
            { label: 'Tokens', numeric: true },
            { label: 'Storage', numeric: true },
          ]}
        >
          {lines.map((line) => (
            <tr key={line.databaseId} className={rowClass}>
              <td className='max-w-48'>
                <DatabaseName label={databaseLabel(line.databaseId, names)} className='block' />
              </td>
              <td className={numericCell}>{count(line.computeCalls)}</td>
              <td className={`${numericCell} ${line.computeFailed > 0n ? 'text-destructive' : 'text-muted-foreground'}`}>{count(line.computeFailed)}</td>
              <td className={numericCell}>{seconds(line.computeMs)}</td>
              <td className={numericCell}>{count(line.inferenceRequests)}</td>
              <td className={numericCell}>{count(line.inferenceTokens)}</td>
              <td className={numericCell}>{formatBytes(line.storagePeakBytes)}</td>
            </tr>
          ))}
        </Table>
      </section>

      <div className='grid grid-cols-1 items-start gap-3 @2xl/view:grid-cols-2 @3xl/view:gap-4'>
        <Panel {...enter(2)} title='Top compute tasks' description={`Calls in the last ${days} days`}>
          <RankedList
            empty='No compute usage.'
            rows={tasks.map((task) => ({
              key: task.taskIdentifier,
              label: <span className='min-w-0 truncate font-mono text-xs'>{task.taskIdentifier}</span>,
              value: count(task.calls),
              share: Number(task.calls) / busiestTask,
              extra: task.failed > 0n ? <span className='shrink-0 text-xs text-destructive tabular-nums'>{count(task.failed)} failed</span> : undefined,
            }))}
          />
        </Panel>

        <Panel {...enter(3)} title='Top inference models' description={`Tokens in the last ${days} days`}>
          <RankedList
            empty='No inference usage.'
            rows={models.map((model) => ({
              key: model.model,
              label: <span className='min-w-0 truncate font-mono text-xs'>{model.model}</span>,
              value: count(model.tokens),
              share: Number(model.tokens) / busiestModel,
            }))}
          />
        </Panel>
      </div>
    </ViewBody>
  );
}
