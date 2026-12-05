import { Check, History, LoaderCircle } from 'lucide-react';
import { EmptyState } from '@constructive-io/ui/workspace-kit';
import { useEffect, useEffectEvent, useState } from 'react';

import { type Commit, type createFlowsApi, errorMessage, type Execution, type Store } from './flows-api';
import { duration, RunIcon } from './run-details';
import { durationMs } from './run-model';

type Api = ReturnType<typeof createFlowsApi>;

const ROW =
  'flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left outline-none hover:bg-overlay-hover focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset';

/** Loads the list again when `version` changes. The old rows stay until the new ones arrive. */
function useRows<T>(version: string | undefined, load: () => Promise<T[]>) {
  const [state, setState] = useState<{ rows?: T[]; error?: string }>({});
  const start = useEffectEvent(load);
  useEffect(() => {
    let ignore = false;
    start().then(
      (rows) => {
        if (!ignore) setState({ rows });
      },
      (error) => {
        if (!ignore) setState({ error: errorMessage(error) });
      },
    );
    return () => {
      ignore = true;
    };
  }, [version]);
  return state;
}

function ListState({ error, empty }: { error?: string; empty?: string }) {
  return error ? (
    <p role='alert' className='text-destructive [overflow-wrap:anywhere]'>{error}</p>
  ) : (
    <div role='status'><EmptyState icon={empty ? History : LoaderCircle} title={empty ?? 'Loading history…'} description={empty ? 'Saved versions and completed runs appear here as you work.' : 'Fetching the latest entries.'} className='px-2 py-6' /></div>
  );
}

export function Versions({ api, store, tip, current, onVisit }: {
  api: Api;
  store: Store;
  tip?: string;
  current?: string;
  onVisit: (commit: Commit) => void;
}) {
  const { rows, error } = useRows(tip, () => (tip ? api.commits(store, tip) : Promise.resolve([])));
  if (!rows?.length) return <ListState error={error} empty={rows && 'No saved versions'} />;
  return (
    <>
      {current !== tip && (
        <p className='mb-2 text-muted-foreground'>Saving from here removes the newer versions from this list.</p>
      )}
      <ul className='-mx-2'>
        {[...rows].reverse().map((commit) => (
          <li key={commit.id}>
            <button
              type='button'
              className={ROW}
              aria-pressed={commit.id === current}
              title={commit.id}
              onClick={() => onVisit(commit)}
            >
              <span className='min-w-0 flex-1 truncate'>
                {commit.message?.replace('Save from Desktop: ', '') ?? 'Untitled flow'}
              </span>
              <span className='shrink-0 text-muted-foreground tabular-nums'>
                {new Date(commit.date).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
              </span>
              <Check
                aria-hidden='true'
                className={`size-3.5 shrink-0 text-primary ${commit.id === current ? '' : 'opacity-0'}`}
              />
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

export function PastRuns({ api, store, onOpen }: {
  api: Api;
  store: Store;
  onOpen: (run: Execution) => void;
}) {
  const { rows, error } = useRows(store.id, () => api.history(store));
  if (!rows?.length) return <ListState error={error} empty={rows && 'No runs yet'} />;
  return (
    <ul className='-mx-2'>
      {rows.map((run) => (
        <li key={run.id}>
          <button type='button' className={ROW} title={run.errorMessage ?? undefined} onClick={() => onOpen(run)}>
            <RunIcon status={run.status} />
            <span className='min-w-0 flex-1 truncate tabular-nums'>
              {new Date(run.startedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' })}
            </span>
            <span className='text-muted-foreground tabular-nums'>
              {duration(durationMs(run.startedAt, run.completedAt))}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
