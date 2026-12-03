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
import {
  connect,
  disconnect,
  moveNode,
  nextName,
  nextNodePosition,
  removeNode,
  renameNode,
  samePort,
  setNodeProperty,
} from './graph-model';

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
  scopeId,
  flow,
  initial,
  functions,
  onSaved,
}: {
  api: Api;
  store?: Store;
  scopeId: string;
  flow?: Flow;
  initial: OpenFlow;
  functions: FunctionDefinition[];
  onSaved: (store: Store, graph: Graph) => void;
}) {
  const [opened, setOpened] = useState(initial);
  const [dirty, setDirty] = useState(!store);
  const [target, setTarget] = useState(store);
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
  const selectedNode = graph.nodes.find((node) => node.name === selected);

  function deleteSelection() {
    if (!selectedNode || activity) return;
    change(removeNode(graph, selectedNode));
    setSelected(null);
    if (source?.node === selectedNode.name) setSource(null);
  }

  function renameSelection(name: string) {
    if (!selectedNode || activity) return;
    setError('');
    try {
      const next = renameNode(graph, selectedNode, name);
      const renamed = next.nodes[graph.nodes.indexOf(selectedNode)];
      change(next);
      setSelected(renamed.name);
      if (source?.node === selectedNode.name) setSource({ ...source, node: renamed.name });
    } catch (error) {
      setError(message(error));
    }
  }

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
      const name = graph.name.trim() || 'Untitled flow';
      const destination = target ?? (await api.createStore(scopeId, name));
      setTarget(destination);
      const snapshot = { ...graph, name };
      await api.save(destination, flow, snapshot);
      setOpened({ graph: snapshot, canonical: false });
      setDirty(false);
      setNotice('Draft saved');
      onSaved(destination, snapshot);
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
      setRunId(
        await api.run(
          { scopeId: target?.scopeId ?? scopeId },
          flow,
          opened,
          inputs as Record<string, unknown>,
        ),
      );
    } catch (error) {
      setError(error instanceof SyntaxError ? 'Run inputs are not valid JSON.' : message(error));
    } finally {
      setActivity(null);
    }
  }

  return (
    <div
      className='flex min-h-0 flex-1 flex-col'
      onKeyDown={(event) => {
        if (
          !selectedNode ||
          activity ||
          !['Delete', 'Backspace'].includes(event.key) ||
          !(event.target instanceof Element) ||
          event.target.closest('input, textarea, select, [contenteditable]')
        )
          return;
        event.preventDefault();
        deleteSelection();
      }}
    >
      <PluginToolbar>
        <label className='flex min-w-0 items-center gap-2 text-xs'>
          Flow name
          <input
            className='min-w-0 rounded border border-input bg-background px-2 py-1'
            value={graph.name}
            disabled={!!activity}
            onChange={(event) => change({ ...graph, name: event.target.value })}
          />
        </label>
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
          disabled={!dirty || !!activity || (!target && !scopeId)}
        >
          {activity === 'saving' ? 'Saving…' : 'Save draft'}
        </Button>
        <Button
          size='sm'
          onClick={() => void start()}
          disabled={!!activity || !!runId || !graph.nodes.length || !target}
        >
          {activity === 'starting' ? 'Starting…' : 'Run on server'}
        </Button>
        <Button
          size='sm'
          variant='outline'
          onClick={() => {
            const url = URL.createObjectURL(
              new Blob([JSON.stringify(graph, null, 2)], {
                type: 'application/json',
              }),
            );
            const link = document.createElement('a');
            link.href = url;
            link.download = `${graph.name.trim() || 'flow'}.json`;
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 0);
          }}
        >
          Export JSON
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
              node={selectedNode}
              definitions={
                selectedNode
                  ? (lookup.get(selectedNode.type)?.props ??
                    graph.definitions?.find(
                      (definition) =>
                        `${definition.category}:${definition.name}` === selectedNode.type ||
                        `${definition.category}/${definition.name}` === selectedNode.type,
                    )?.props ??
                    [])
                  : []
              }
              disabled={!!activity}
              onRename={renameSelection}
              onProperty={(prop, value) => {
                if (selectedNode && !activity)
                  change(setNodeProperty(graph, selectedNode.name, prop, value));
              }}
              onDeleteNode={deleteSelection}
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
