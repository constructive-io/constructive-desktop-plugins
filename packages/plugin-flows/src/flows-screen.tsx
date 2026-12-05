import { PluginErrorState, usePluginHost } from '@constructive-desktop/plugin-sdk';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@constructive-io/ui/alert-dialog';
import { buttonVariants } from '@constructive-io/ui/button';
import { EmptyState } from '@constructive-io/ui/workspace-kit';
import { LoaderCircle } from 'lucide-react';
import type { Graph } from '@fbp/types';
import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';

import { Notice } from './floating';
import { FlowActions } from './flow-actions';
import { FlowPicker } from './flow-picker';
import { FlowWorkspace, UNTITLED } from './flow-workspace';
import { createFlowsApi, errorMessage, type Flow, type OpenFlow, type Store } from './flows-api';
import { readGraph } from './graph-model';

type Catalog = Awaited<ReturnType<ReturnType<typeof createFlowsApi>['catalog']>>;
type View = { id: number; store?: Store; flow?: Flow; initial: OpenFlow };
type Confirmation = { title: string; detail?: string; action: string; run: () => void };

function blank(name = ''): Graph {
  return { name, context: 'function', nodes: [], edges: [] };
}

export default function FlowsScreen() {
  const host = usePluginHost();
  const api = useMemo(() => createFlowsApi(host), [host]);
  const projectDatabase = host.project?.databaseId;
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [failure, setFailure] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [view, setView] = useState<View | null>(null);
  const [opening, setOpening] = useState('');
  const [status, setStatus] = useState({ name: '', edited: false });
  const [error, setError] = useState('');
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [confirming, setConfirming] = useState(false);
  const importInput = useRef<HTMLInputElement>(null);
  const request = useRef(0);
  const databaseId = projectDatabase || view?.store?.databaseId || catalog?.stores[0]?.databaseId || '';
  const stores = catalog?.stores.filter((store) => store.databaseId === databaseId) ?? [];

  async function open(store: Store, flow?: Flow) {
    const id = ++request.current;
    setError('');
    setOpening(flow?.name ?? store.name);
    try {
      const initial = await api.open(store, flow);
      if (id !== request.current) return;
      setView({
        id,
        store,
        flow,
        initial: initial ?? { graph: blank(store.name), canonical: false },
      });
      setOpening('');
    } catch (error) {
      if (id !== request.current) return;
      setOpening('');
      setError(`Could not open this flow. ${errorMessage(error)}`);
    }
  }

  function openDraft(graph: Graph) {
    setError('');
    setOpening('');
    setView({ id: ++request.current, initial: { graph, canonical: false } });
  }

  function openFirst({ stores, flows }: Catalog) {
    const [store] = stores;
    if (store) void open(store, flows.find((flow) => flow.storeId === store.id));
    else openDraft(blank());
  }

  const onCatalog = useEffectEvent((next: Catalog) => {
    setCatalog(next);
    openFirst(next);
  });

  useEffect(() => {
    let ignore = false;
    api.catalog(projectDatabase).then(
      (next) => {
        if (!ignore) onCatalog(next);
      },
      (error) => {
        if (!ignore) setFailure(errorMessage(error));
      },
    );
    return () => {
      ignore = true;
    };
  }, [api, projectDatabase, attempt]);

  function refresh() {
    api.catalog(databaseId || undefined).then(setCatalog, (error) => setError(errorMessage(error)));
  }

  function confirm(next: Confirmation) {
    setConfirmation(next);
    setConfirming(true);
  }

  /** Leaving a flow drops its unsaved edits, so ask first. */
  function leave(run: () => void) {
    if (status.edited)
      confirm({ title: `Discard your changes to ${status.name}?`, action: 'Discard', run });
    else run();
  }

  async function importFile(file: File) {
    try {
      const graph = readGraph(JSON.parse(await file.text()));
      if (!graph) throw new Error('The file has no flow with a name, nodes and edges.');
      leave(() => openDraft(graph));
    } catch (error) {
      setError(`Could not import this file. ${errorMessage(error)}`);
    }
  }

  async function deleteStore(store: Store) {
    setError('');
    try {
      await api.deleteStore(store);
      const next = await api.catalog(projectDatabase);
      setCatalog(next);
      openFirst(next);
    } catch (error) {
      setError(`Could not delete ${store.name}. ${errorMessage(error)}`);
    }
  }

  if (failure)
    return (
      <PluginErrorState
        message={failure}
        onRetry={() => {
          setFailure('');
          setAttempt(attempt + 1);
        }}
      />
    );

  const loading = !view || !!opening;
  return (
    <section
      aria-label='Flows'
      aria-busy={loading}
      className='relative grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_auto] grid-rows-[2.5rem_minmax(0,1fr)]'
    >
      <div className='col-start-1 row-start-1 flex min-w-0 items-center pl-1.5'>
        <FlowPicker
          name={opening || status.name || UNTITLED}
          stores={stores}
          flows={catalog?.flows ?? []}
          current={{ storeId: view?.store?.id, flowId: view?.flow?.id }}
          onOpenList={refresh}
          onPick={(store, flow) => {
            if (view?.store?.id === store.id && view.flow?.id === flow?.id) {
              request.current++;
              setOpening('');
            } else leave(() => void open(store, flow));
          }}
          onDraft={(graph) => leave(() => openDraft(graph))}
          onImport={() => importInput.current?.click()}
        />
      </div>
      <input
        ref={importInput}
        type='file'
        aria-label='Import flow file'
        accept='.json,application/json'
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void importFile(file);
          event.target.value = '';
        }}
      />
      {view && catalog ? (
        <FlowWorkspace
          key={view.id}
          api={api}
          store={view.store}
          databaseId={databaseId}
          flow={view.flow}
          initial={view.initial}
          functions={catalog.functions}
          onStatus={setStatus}
          onSaved={(store) => {
            setView((shown) => (shown?.id === view.id ? { ...shown, store } : shown));
            refresh();
          }}
          onDelete={() => {
            const { store } = view;
            if (!store) return;
            const published = catalog.flows.filter((flow) => flow.storeId === store.id);
            confirm({
              title: `Delete ${store.name}?`,
              detail:
                published.length > 1
                  ? `This deletes ${published.map(({ name }) => name).join(', ')} and their saved versions.`
                  : 'This deletes its saved versions too.',
              action: 'Delete',
              run: () => void deleteStore(store),
            });
          }}
        />
      ) : (
        <div inert className='col-start-2 row-start-1 flex items-center gap-0.5 pr-1.5'>
          <FlowActions save='saved' empty />
        </div>
      )}
      <div
        aria-hidden={!loading}
        className={`col-span-full row-start-2 z-20 grid place-items-center bg-background/70 transition-opacity motion-reduce:transition-none ${
          loading ? 'opacity-100 delay-150 duration-250' : 'pointer-events-none opacity-0 duration-150'
        }`}
      >
        {loading && <div role='status' aria-live='polite'><EmptyState icon={LoaderCircle} title='Opening flow…' description='Loading your flow and available nodes.' /></div>}
      </div>
      <div className='pointer-events-none absolute inset-x-0 top-10 z-30 *:pointer-events-auto'>
        <Notice message={error} onClose={() => setError('')} />
      </div>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirmation?.title}</AlertDialogTitle>
            {confirmation?.detail && (
              <AlertDialogDescription>{confirmation.detail}</AlertDialogDescription>
            )}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: 'destructive', wrap: true })}
              onClick={() => confirmation?.run()}
            >
              {confirmation?.action}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
