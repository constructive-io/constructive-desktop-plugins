import type { createBillingApi } from '../billing-api';
import { databaseLabel, formatBytes, shortId, topModels, topTasks, transferMegabytes, usageByDatabase, usageTotals } from '../billing-model';
import type { PlatformDatabase, createPlatformApi } from '../platform-api';
import { useLoad } from '../use-load';
import { BillingError, BillingState, Panel, Partial, Stat, Table } from './kit';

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

  return (
    <div className='@container flex min-h-0 flex-1 flex-col overflow-auto'>
      {!usage.complete ? <Partial /> : null}
      <div className='grid gap-3 p-3 @sm:grid-cols-2 @2xl:grid-cols-4'>
        <Stat label='Compute calls' value={count(totals.computeCalls)} hint={`${count(totals.computeFailed)} failed`} />
        <Stat label='Compute time' value={seconds(totals.computeMs)} />
        <Stat label='Inference tokens' value={count(totals.inferenceTokens)} hint={`${count(totals.inferenceRequests)} requests`} />
        <Stat label='Storage peak' value={formatBytes(totals.storagePeakBytes)} hint='Bytes held, the largest day' />
        <Stat label='Transfer' value={`${count(transferMegabytes(usage.transfer))} MB`} hint='Static site egress, charged per whole MiB' />
      </div>
      <p className='px-3 text-xs text-muted-foreground'>
        Usage is rolled up once a day for the day before, so today&apos;s usage appears tomorrow.
      </p>

      {databases.failed ? <p className='px-3 pt-2 text-xs text-muted-foreground'>Database names unavailable; showing ids.</p> : null}
      <Table head={['Database', 'Compute calls', 'Failed', 'Compute time', 'Inference requests', 'Tokens', 'Storage peak']}>
        {lines.map((line) => (
          <tr key={line.databaseId}>
            <td className='max-w-64 truncate' title={databaseLabel(line.databaseId, names)}>
              {shortId(databaseLabel(line.databaseId, names))}
            </td>
            <td className='tabular-nums'>{count(line.computeCalls)}</td>
            <td className='tabular-nums'>{count(line.computeFailed)}</td>
            <td className='tabular-nums'>{seconds(line.computeMs)}</td>
            <td className='tabular-nums'>{count(line.inferenceRequests)}</td>
            <td className='tabular-nums'>{count(line.inferenceTokens)}</td>
            <td className='tabular-nums'>{formatBytes(line.storagePeakBytes)}</td>
          </tr>
        ))}
      </Table>

      <div className='grid gap-3 p-3 @2xl:grid-cols-2'>
        <Panel title='Top compute tasks' description={`Calls in the last ${days} days`}>
          {tasks.length ? (
            <ul className='flex flex-col gap-2 text-sm'>
              {tasks.map((task) => (
                <li key={task.taskIdentifier} className='flex items-center gap-2'>
                  <span className='min-w-0 flex-1 truncate font-mono text-xs'>{task.taskIdentifier}</span>
                  <span className='text-muted-foreground tabular-nums'>{count(task.calls)} calls</span>
                  {task.failed > 0n ? <span className='text-xs text-destructive tabular-nums'>{count(task.failed)} failed</span> : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className='text-sm text-muted-foreground'>No compute usage.</p>
          )}
        </Panel>

        <Panel title='Top inference models' description={`Tokens in the last ${days} days`}>
          {models.length ? (
            <ul className='flex flex-col gap-2 text-sm'>
              {models.map((model) => (
                <li key={model.model} className='flex items-center gap-2'>
                  <span className='min-w-0 flex-1 truncate font-mono text-xs'>{model.model}</span>
                  <span className='text-muted-foreground tabular-nums'>{count(model.tokens)} tokens</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className='text-sm text-muted-foreground'>No inference usage.</p>
          )}
        </Panel>
      </div>
    </div>
  );
}
