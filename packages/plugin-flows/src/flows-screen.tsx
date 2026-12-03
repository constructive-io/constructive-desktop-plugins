import {
  PluginEmptyState,
  PluginErrorState,
  PluginToolbar,
  usePluginHost,
} from '@constructive-desktop/plugin-sdk';
import { Button } from '@constructive-io/ui/button';
import { nativeSelectClass } from '@constructive-io/ui/workspace-kit';
import { exampleFlows } from '@fbp/examples';
import { useEffect, useMemo, useState } from 'react';

import { FlowWorkspace } from './flow-workspace';
import { createFlowsApi, type OpenFlow } from './flows-api';

type Catalog = Awaited<ReturnType<ReturnType<typeof createFlowsApi>['catalog']>>;
type Load<T> =
  | { state: 'loading' }
  | { state: 'error'; message: string }
  | { state: 'ready'; value: T };

const UUID = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export default function FlowsScreen() {
  const host = usePluginHost();
  const api = useMemo(() => createFlowsApi(host), [host]);
  const [catalog, setCatalog] = useState<Load<Catalog>>({ state: 'loading' });
  const [catalogVersion, setCatalogVersion] = useState(0);
  const [openVersion, setOpenVersion] = useState(0);
  const [storeId, setStoreId] = useState('');
  const [flowId, setFlowId] = useState('');
  const [opened, setOpened] = useState<Load<OpenFlow | null>>({ state: 'loading' });
  const [exampleId, setExampleId] = useState('');
  const [scope, setScope] = useState('');
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState('');

  useEffect(() => {
    let ignore = false;
    api.catalog().then(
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
  }, [api, catalogVersion]);

  const stores = catalog.state === 'ready' ? catalog.value.stores : [];
  const selectedByFlow =
    catalog.state === 'ready' ? catalog.value.flows.find((flow) => flow.id === flowId) : undefined;
  const store =
    stores.find((store) => store.id === (selectedByFlow?.storeId ?? storeId)) ?? stores[0];
  const flows =
    catalog.state === 'ready'
      ? catalog.value.flows.filter((flow) => flow.storeId === store?.id)
      : [];
  const flow = flows.find((flow) => flow.id === flowId) ?? flows[0];

  useEffect(() => {
    if (!store) return;
    let ignore = false;
    api.open(store, flow).then(
      (value) => {
        if (!ignore) setOpened({ state: 'ready', value });
      },
      (error) => {
        if (!ignore) setOpened({ state: 'error', message: message(error) });
      },
    );
    return () => {
      ignore = true;
    };
  }, [api, store, flow, openVersion]);

  function refresh() {
    setOpened({ state: 'loading' });
    setCatalog({ state: 'loading' });
    setCatalogVersion((version) => version + 1);
  }

  async function importExample() {
    const example = exampleFlows.find(({ id }) => id === exampleId);
    if (!example) return;
    setImporting(true);
    setImportError('');
    try {
      const scopeId = store?.scopeId ?? scope.trim();
      if (!UUID.test(scopeId))
        throw new Error('Enter the compute scope’s UUID to import an example.');
      const id = await api.importExample(scopeId, example.graph);
      setFlowId(id);
      setExampleId('');
      refresh();
    } catch (error) {
      setImportError(message(error));
    } finally {
      setImporting(false);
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
            value={store?.id ?? ''}
            disabled={!stores.length || importing}
            onChange={(event) => {
              setStoreId(event.target.value);
              setFlowId('');
              setOpened({ state: 'loading' });
            }}
          >
            {!stores.length && <option value=''>No stores</option>}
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
            value={flow?.id ?? ''}
            disabled={!flows.length || importing}
            onChange={(event) => {
              setFlowId(event.target.value);
              setOpened({ state: 'loading' });
            }}
          >
            {!flows.length && <option value=''>No published flows</option>}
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
            value={exampleId}
            disabled={importing}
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
        {exampleId && !store && (
          <label className='flex min-w-0 items-center gap-2 text-xs'>
            Compute scope UUID
            <input
              className='min-w-0 rounded border border-input bg-background px-2 py-1'
              value={scope}
              onChange={(event) => setScope(event.target.value)}
            />
          </label>
        )}
        <Button
          size='sm'
          variant='outline'
          disabled={!exampleId || importing}
          onClick={() => void importExample()}
        >
          {importing ? 'Importing…' : 'Import example'}
        </Button>
      </PluginToolbar>
      {importError && <PluginErrorState message={importError} />}
      {!store ? (
        <PluginEmptyState title='No flow stores yet'>
          Choose an example to import into your compute scope.
        </PluginEmptyState>
      ) : opened.state === 'error' ? (
        <PluginErrorState
          message={opened.message}
          onRetry={() => {
            setOpened({ state: 'loading' });
            setOpenVersion((version) => version + 1);
          }}
        />
      ) : opened.state === 'loading' ? (
        <PluginEmptyState title='Opening flow…' />
      ) : opened.value ? (
        <FlowWorkspace
          key={`${store.id}:${flow?.id ?? ''}`}
          api={api}
          store={store}
          flow={flow}
          initial={opened.value}
          functions={catalog.value.functions}
        />
      ) : (
        <PluginEmptyState title='No flow in this store'>
          Select another store or import an example.
        </PluginEmptyState>
      )}
    </section>
  );
}
