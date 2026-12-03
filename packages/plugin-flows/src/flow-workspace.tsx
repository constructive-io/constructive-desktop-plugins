import {
  PluginEmptyState,
  PluginErrorState,
  PluginToolbar,
} from '@constructive-desktop/plugin-sdk';
import { Button } from '@constructive-io/ui/button';
import { nativeSelectClass } from '@constructive-io/ui/workspace-kit';
import type { EdgeEndpoint, Graph } from '@fbp/types';
import { useEffect, useState } from 'react';

import { FlowDetails } from './flow-details';
import {
  type createFlowsApi,
  type Flow,
  type FunctionDefinition,
  type OpenFlow,
  type Store,
} from './flows-api';
import { FlowsCanvas } from './flows-canvas';
import { connect, disconnect, moveNode, nextName, nextNodePosition, samePort } from './graph-model';

type Api = ReturnType<typeof createFlowsApi>;
type Run = Awaited<ReturnType<Api['execution']>>;
const RUN_FINISHED = new Set(['completed', 'failed', 'cancelled', 'timed_out']);

function typeOf(fn: FunctionDefinition) {
  return fn.taskIdentifier ?? `${fn.category}:${fn.name}`;
}

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export function FlowWorkspace({
  api,
  store,
  flow,
  initial,
  functions,
}: {
  api: Api;
  store: Store;
  flow: Flow | undefined;
  initial: OpenFlow;
  functions: FunctionDefinition[];
}) {
  const [opened, setOpened] = useState(initial);
  const [dirty, setDirty] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [source, setSource] = useState<EdgeEndpoint | null>(null);
  const [error, setError] = useState('');
  const [activity, setActivity] = useState<'saving' | 'starting' | null>(null);
  const [notice, setNotice] = useState('');
  const [runId, setRunId] = useState<string | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [input, setInput] = useState('{}');
  const { graph } = opened;
  const lookup = new Map(functions.map((fn) => [typeOf(fn), fn]));

  useEffect(() => {
    if (!runId) return;
    let cancelled = false;
    let timeout: ReturnType<typeof setTimeout>;
    async function poll(id: string) {
      try {
        const next = await api.execution(id);
        if (cancelled) return;
        setRun(next);
        if (RUN_FINISHED.has(next.status)) setRunId(null);
        else timeout = setTimeout(() => void poll(id), 1200);
      } catch (error) {
        if (!cancelled) {
          setError(message(error));
          setRunId(null);
        }
      }
    }
    void poll(runId);
    return () => {
      cancelled = true;
      clearTimeout(timeout);
    };
  }, [api, runId]);

  function change(next: Graph) {
    if (next === graph) return;
    setOpened({ graph: next, canonical: false });
    setDirty(true);
    setNotice('');
  }

  function addNode(type: string) {
    const fn = lookup.get(type);
    if (!fn) return;
    const name = nextName(graph, type);
    change({
      ...graph,
      nodes: [
        ...graph.nodes,
        {
          name,
          type,
          meta: nextNodePosition(graph.nodes),
          inputs: fn.inputs,
          outputs: fn.outputs,
          props: fn.props.map((prop) => ({
            name: prop.name,
            type: prop.type,
            value: prop.default ?? null,
          })),
        },
      ],
    });
    setSelected(name);
  }

  function portClick(end: EdgeEndpoint, output: boolean) {
    setError('');
    if (output) {
      setSource(source && samePort(source, end) ? null : end);
      return;
    }
    if (!source) {
      setError('Choose an output port first, then choose an input port.');
      return;
    }
    try {
      change(connect(graph, source, end));
      setSource(null);
    } catch (error) {
      setError(message(error));
    }
  }

  async function save() {
    setActivity('saving');
    setError('');
    try {
      await api.save(store, flow, graph);
      setDirty(false);
      setNotice('Draft saved');
    } catch (error) {
      setError(message(error));
    } finally {
      setActivity(null);
    }
  }

  async function start() {
    setError('');
    setActivity('starting');
    try {
      const inputs: unknown = JSON.parse(input);
      if (!inputs || typeof inputs !== 'object' || Array.isArray(inputs)) {
        throw new Error('Enter run inputs as a JSON object.');
      }
      setRun(null);
      setRunId(await api.run(store, flow, opened, inputs as Record<string, unknown>));
    } catch (error) {
      setError(error instanceof SyntaxError ? 'Run inputs are not valid JSON.' : message(error));
    } finally {
      setActivity(null);
    }
  }

  return (
    <div className='flex min-h-0 flex-1 flex-col'>
      <PluginToolbar>
        <label className='flex min-w-0 items-center gap-2 text-xs'>
          Add node
          <select
            className={nativeSelectClass}
            value=''
            disabled={!functions.length || !!activity}
            onChange={(event) => addNode(event.target.value)}
          >
            <option value=''>
              {functions.length ? 'Choose a function' : 'No functions available'}
            </option>
            {functions.map((fn) => (
              <option key={fn.id} value={typeOf(fn)}>
                {typeOf(fn)}
              </option>
            ))}
          </select>
        </label>
        <Button
          size='sm'
          variant='outline'
          onClick={() => void save()}
          disabled={!dirty || !!activity}
        >
          {activity === 'saving' ? 'Saving…' : 'Save draft'}
        </Button>
        <Button
          size='sm'
          onClick={() => void start()}
          disabled={!!activity || !!runId || !graph.nodes.length}
        >
          {activity === 'starting' ? 'Starting…' : 'Run on server'}
        </Button>
        <span role='status' className='text-xs text-muted-foreground'>
          {dirty ? 'Unsaved draft' : notice}
        </span>
      </PluginToolbar>
      {!!graph.inputs?.length && (
        <label className='flex items-center gap-2 px-3 py-2 text-xs'>
          Run inputs (JSON)
          <input
            className='min-w-0 flex-1 rounded border border-input bg-background px-2 py-1 font-mono'
            value={input}
            onChange={(event) => setInput(event.target.value)}
          />
        </label>
      )}
      {error && <PluginErrorState message={error} />}
      {source && (
        <div className='flex items-center justify-between px-3 py-1 text-xs text-muted-foreground'>
          Choose an input to connect to {source.node}.{source.port}.
          <Button variant='ghost' size='sm' onClick={() => setSource(null)}>
            Cancel
          </Button>
        </div>
      )}
      {(runId || run) && (
        <div role='status' className='border-b border-border px-3 py-2 text-xs'>
          Run: {run?.status ?? 'waiting for the server'}
          {run?.errorMessage && ` — ${run.errorMessage}`}
          {run?.status === 'completed' && run.outputPayload != null && (
            <pre className='max-h-24 overflow-auto whitespace-pre-wrap'>
              {JSON.stringify(run.outputPayload, null, 2)}
            </pre>
          )}
        </div>
      )}
      {graph.nodes.length === 0 ? (
        <PluginEmptyState title='This flow has no nodes'>
          Choose a function to add the first node.
        </PluginEmptyState>
      ) : (
        <div className='@container flex min-h-0 flex-1 overflow-auto'>
          <div className='flex min-h-0 min-w-0 flex-1 flex-col @2xl:flex-row'>
            <FlowsCanvas
              graph={graph}
              functions={lookup}
              selected={selected}
              source={source}
              states={run?.nodes}
              onSelect={setSelected}
              onMove={(name, x, y) => {
                if (!activity) change(moveNode(graph, name, x, y));
              }}
              onPort={(end, output) => {
                if (!activity) portClick(end, output);
              }}
            />
            <FlowDetails
              graph={graph}
              node={graph.nodes.find((node) => node.name === selected)}
              onDeleteEdge={(key) => {
                if (!activity) change(disconnect(graph, key));
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
