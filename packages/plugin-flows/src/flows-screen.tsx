import {
  PluginEmptyState,
  PluginErrorState,
  PluginToolbar,
  usePluginHost,
} from '@constructive-desktop/plugin-sdk';
import { Button } from '@constructive-io/ui/button';
import { nativeSelectClass } from '@constructive-io/ui/workspace-kit';
import { exampleFlows } from '@fbp/examples';
import type { Graph } from '@fbp/types';
import { useEffect, useMemo, useRef, useState } from 'react';

import { FlowWorkspace } from './flow-workspace';
import { createFlowsApi, type OpenFlow, type Store } from './flows-api';
import { readGraph } from './graph-model';

type Catalog = Awaited<ReturnType<ReturnType<typeof createFlowsApi>['catalog']>>;
type Load<T> =
  { state: 'loading' } | { state: 'error'; message: string } | { state: 'ready'; value: T };

const UUID = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function blank(name = ''): Graph {
  return { name, context: 'function', nodes: [], edges: [] };
}

function workspaceKey(store: Store | undefined, flowId: string | undefined, version: number) {
  return JSON.stringify([store?.scopeId, store?.id, flowId, version]);
}

export default function FlowsScreen() {
  const host = usePluginHost();
  const api = useMemo(() => createFlowsApi(host), [host]);
  const [catalog, setCatalog] = useState<Load<Catalog>>({ state: 'loading' });
  const [catalogVersion, setCatalogVersion] = useState(0);
  const [openVersion, setOpenVersion] = useState(0);
  const [storeId, setStoreId] = useState('');
  const [flowId, setFlowId] = useState('');
  const [snapshot, setSnapshot] = useState<{ key: string; load: Load<OpenFlow | null> } | null>(null);
  const [exampleId, setExampleId] = useState('');
  const [scope, setScope] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [draft, setDraft] = useState<{ version: number; graph: Graph } | null>(null);
  const [storeName, setStoreName] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const importInput = useRef<HTMLInputElement>(null);
  const draftVersion = useRef(0);
  const databaseId =
    host.project && 'databaseId' in host.project && typeof host.project.databaseId === 'string'
      ? host.project.databaseId
      : '';
  const visibleStores = catalog.state === 'ready' ? catalog.value.stores : [];
  const selectedByFlow =
    catalog.state === 'ready' ? catalog.value.flows.find((flow) => flow.id === flowId) : undefined;
  const candidate =
    visibleStores.find((store) => store.id === (selectedByFlow?.storeId ?? storeId)) ?? visibleStores[0];
  const scopeId = databaseId || candidate?.scopeId || scope.trim();
  const activeScope = UUID.test(scopeId) ? scopeId : undefined;
  const stores = visibleStores.filter((store) => store.scopeId === activeScope);
  const store = stores.find((store) => store.id === candidate?.id) ?? stores[0];
  const flows =
    catalog.state === 'ready'
      ? catalog.value.flows.filter((flow) => flow.storeId === store?.id)
      : [];
  const flow = flows.find((flow) => flow.id === flowId) ?? flows[0];
  const key = workspaceKey(store, flow?.id, openVersion);
  if (snapshot && snapshot.key !== key) setSnapshot(null);
  const opened = snapshot?.key === key ? snapshot.load : { state: 'loading' as const };

  useEffect(() => {
    let ignore = false;
    api.catalog(activeScope).then(
      (value) => {
        if (!ignore) setCatalog({ state: 'ready', value });
      },
      (error) => {
        if (!ignore) setCatalog({ state: 'error', message: message(error) });
      },
    );
    return () => {
      ignore = true;
    };
  }, [api, activeScope, catalogVersion]);

  useEffect(() => {
    if (!store || draft) return;
    let ignore = false;
    api.open(store, flow).then(
      (value) => {
        if (!ignore) setSnapshot({ key, load: { state: 'ready', value } });
      },
      (error) => {
        if (!ignore) setSnapshot({ key, load: { state: 'error', message: message(error) } });
      },
    );
    return () => {
      ignore = true;
    };
  }, [api, store, flow, key, draft]);

  function refresh() {
    setCatalogVersion((version) => version + 1);
  }

  function openDraft(graph: Graph) {
    setActionError('');
    setDraft({ version: ++draftVersion.current, graph });
  }

  function tryExample() {
    const example = exampleFlows.find(({ id }) => id === exampleId);
    if (!example) return;
    openDraft(structuredClone(example.graph));
    setExampleId('');
  }

  async function importFile(file: File) {
    try {
      const graph = readGraph(JSON.parse(await file.text()));
      if (!graph)
        throw new Error('Choose a JSON file containing a named flow with nodes and edges.');
      openDraft(graph);
    } catch (error) {
      setActionError(`Could not import flow: ${message(error)}`);
    }
  }

  function selectStore(id: string) {
    setStoreId(id);
    setFlowId('');
    setDraft(null);
    setOpenVersion((version) => version + 1);
    setConfirmDelete(false);
    setActionError('');
  }

  async function createStore() {
    setBusy(true);
    setActionError('');
    try {
      const created = await api.createStore(scopeId, storeName.trim());
      selectStore(created.id);
      setStoreName('');
      setShowCreate(false);
      refresh();
    } catch (error) {
      setActionError(message(error));
    } finally {
      setBusy(false);
    }
  }

  async function deleteStore(target: Store) {
    setBusy(true);
    setActionError('');
    try {
      await api.deleteStore(target);
      selectStore('');
      refresh();
    } catch (error) {
      setActionError(message(error));
    } finally {
      setBusy(false);
    }
  }

  if (catalog.state === 'error') {
    return <PluginErrorState message={catalog.message} onRetry={refresh} />;
  }
  if (catalog.state === 'loading') {
    return <PluginEmptyState title='Loading flows…' />;
  }

  return (
    <section aria-label='Flows' className='flex min-h-0 flex-1 flex-col overflow-hidden'>
      <PluginToolbar>
        <label className='flex min-w-0 items-center gap-2 text-xs'>
          Store
          <select
            className={nativeSelectClass}
            aria-label='Store'
            value={draft ? '' : (store?.id ?? '')}
            disabled={!stores.length || busy}
            onChange={(event) => selectStore(event.target.value)}
          >
            {(draft || !stores.length) && (
              <option value='' disabled>
                {draft ? 'New flow draft' : 'No stores'}
              </option>
            )}
            {stores.map((store) => (
              <option key={store.id} value={store.id}>
                {store.name}
              </option>
            ))}
          </select>
        </label>
        <label className='flex min-w-0 items-center gap-2 text-xs'>
          Flow
          <select
            className={nativeSelectClass}
            aria-label='Flow'
            value={draft ? '' : (flow?.id ?? '')}
            disabled={!!draft || !flows.length || busy}
            onChange={(event) => setFlowId(event.target.value)}
          >
            {(!flows.length || draft) && <option value=''>No published flows</option>}
            {flows.map((flow) => (
              <option key={flow.id} value={flow.id}>
                {flow.name}
              </option>
            ))}
          </select>
        </label>
        <label className='flex min-w-0 items-center gap-2 text-xs'>
          Examples
          <select
            className={nativeSelectClass}
            aria-label='Examples'
            value={exampleId}
            disabled={busy}
            onChange={(event) => setExampleId(event.target.value)}
          >
            <option value=''>Choose an example</option>
            {exampleFlows.map((example) => (
              <option key={example.id} value={example.id}>
                {example.name}
              </option>
            ))}
          </select>
        </label>
        <Button size='sm' variant='outline' disabled={!exampleId || busy} onClick={tryExample}>
          Try example
        </Button>
      </PluginToolbar>
      <PluginToolbar>
        <Button size='sm' variant='outline' disabled={busy} onClick={() => openDraft(blank())}>
          New flow
        </Button>
        <Button
          size='sm'
          variant='outline'
          disabled={busy}
          onClick={() => setShowCreate(!showCreate)}
        >
          Create store
        </Button>
        <Button
          size='sm'
          variant='outline'
          disabled={busy || !store || !!draft}
          onClick={() => setConfirmDelete(!confirmDelete)}
        >
          Delete store
        </Button>
        <Button size='sm' variant='outline' disabled={busy} onClick={refresh}>
          Refresh flows
        </Button>
        <Button
          size='sm'
          variant='outline'
          disabled={busy}
          onClick={() => importInput.current?.click()}
        >
          Import JSON
        </Button>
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
      </PluginToolbar>
      {(draft || showCreate) && (
        <PluginToolbar>
          {!databaseId && !store && (
            <label className='flex min-w-0 items-center gap-2 text-xs'>
              Compute scope UUID
              <input
                className='min-w-0 rounded border border-input bg-background px-2 py-1'
                value={scope}
                onChange={(event) => setScope(event.target.value)}
              />
            </label>
          )}
          {showCreate && (
            <form
              className='flex items-center gap-2'
              onSubmit={(event) => {
                event.preventDefault();
                if (UUID.test(scopeId) && storeName.trim()) void createStore();
              }}
            >
              <label className='flex items-center gap-2 text-xs'>
                Store name
                <input
                  className='min-w-0 rounded border border-input bg-background px-2 py-1'
                  value={storeName}
                  onChange={(event) => setStoreName(event.target.value)}
                />
              </label>
              <Button
                size='sm'
                type='submit'
                disabled={busy || !UUID.test(scopeId) || !storeName.trim()}
              >
                Save store
              </Button>
            </form>
          )}
        </PluginToolbar>
      )}
      {confirmDelete && store && !draft && (
        <PluginToolbar>
          <span>Delete {store.name} and its saved flows?</span>
          <Button
            size='sm'
            variant='destructive'
            disabled={busy}
            onClick={() => void deleteStore(store)}
          >
            Confirm delete store
          </Button>
          <Button size='sm' variant='ghost' disabled={busy} onClick={() => setConfirmDelete(false)}>
            Cancel
          </Button>
        </PluginToolbar>
      )}
      {actionError && <PluginErrorState message={actionError} />}
      {draft ? (
        <FlowWorkspace
          key={`draft:${draft.version}`}
          api={api}
          scopeId={UUID.test(scopeId) ? scopeId : ''}
          initial={{ graph: draft.graph, canonical: false }}
          functions={catalog.value.functions}
          onSaved={(destination, saved) => {
            setCatalog((current) =>
              current.state === 'ready' &&
              !current.value.stores.some((entry) => entry.id === destination.id)
                ? {
                    state: 'ready',
                    value: {
                      ...current.value,
                      stores: [...current.value.stores, destination],
                    },
                  }
                : current,
            );
            setStoreId(destination.id);
            setFlowId('');
            setSnapshot({
              key: workspaceKey(destination, undefined, openVersion),
              load: { state: 'ready', value: saved },
            });
            setDraft(null);
            refresh();
          }}
        />
      ) : !store ? (
        <PluginEmptyState title='No flow stores yet'>
          Start a new flow or try an example.
        </PluginEmptyState>
      ) : opened.state === 'error' ? (
        <PluginErrorState
          message={opened.message}
          onRetry={() => setOpenVersion((version) => version + 1)}
        />
      ) : opened.state === 'loading' ? (
        <PluginEmptyState title='Opening flow…' />
      ) : (
        <FlowWorkspace
          key={key}
          api={api}
          store={store}
          scopeId={store.scopeId}
          flow={flow}
          initial={opened.value ?? { graph: blank(store.name), canonical: false }}
          functions={catalog.value.functions}
          onSaved={refresh}
        />
      )}
    </section>
  );
}
