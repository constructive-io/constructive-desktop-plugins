import {
  PluginEmptyState,
  PluginErrorState,
  PluginToolbar,
} from '@constructive-desktop/plugin-sdk';
import { Button } from '@constructive-io/ui/button';
import { nativeSelectClass } from '@constructive-io/ui/workspace-kit';
import type { EdgeEndpoint, Graph } from '@fbp/types';
import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';

import { FlowDetails } from './flow-details';
import {
  collapseSelection,
  copySelection,
  deriveInterface,
  graphAtPath,
  layoutSelection,
  moveSelection,
  pasteSelection,
  replaceAtPath,
} from './canvas-model';
import { NodePalette, paletteFunctions, typeOf } from './node-palette';
import {
  type Commit,
  type createFlowsApi,
  type Execution,
  type Flow,
  type FunctionDefinition,
  type OpenFlow,
  type Store,
} from './flows-api';
import { FlowsCanvas } from './flows-canvas';
import { graphInputs, outputTarget, previewFlow, runInputs } from './run-model';
import { RunDetails, RunHistory } from './run-details';
import {
  authoredName,
  connect,
  disconnect,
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

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function isTextEditor(target: EventTarget) {
  return target instanceof Element && !!target.closest('input, textarea, select, [contenteditable="true"]');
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
  onSaved: (store: Store, saved: OpenFlow) => void;
}) {
  const [opened, setOpened] = useState(initial);
  const [dirty, setDirty] = useState(!store);
  const [target, setTarget] = useState(store);
  const [autoSave, setAutoSave] = useState(false);
  const [tip, setTip] = useState(initial.commitId);
  const [commitId, setCommitId] = useState(initial.commitId);
  const [commits, setCommits] = useState<Commit[]>([]);
  const [showCommits, setShowCommits] = useState(false);
  const [loadingCommits, setLoadingCommits] = useState(false);
  const [commitError, setCommitError] = useState('');
  const lastAutoSave = useRef<Graph>(null);
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  const [source, setSource] = useState<{
    end: EdgeEndpoint;
    output: boolean;
  } | null>(null);
  const [path, setPath] = useState<string[]>([]);
  const [clipboard, setClipboard] = useState<ReturnType<
    typeof copySelection
  > | null>(null);
  const [palette, setPalette] = useState<'open' | 'quick' | null>(null);
  const [error, setError] = useState('');
  const [activity, setActivity] = useState<'saving' | 'starting' | 'previewing' | 'traveling' | null>(null);
  const [notice, setNotice] = useState('');
  const [runId, setRunId] = useState<string | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [overlay, setOverlay] = useState(true);
  const [animate, setAnimate] = useState(true);
  const [showHistory, setShowHistory] = useState(false);
  const [history, setHistory] = useState<Execution[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyVersion, setHistoryVersion] = useState(0);
  const [input, setInput] = useState<string>();
  const [preferredOutput, setPreferredOutput] = useState<string>();
  const [preview, setPreview] = useState<{ node: string; value?: unknown; error?: string }>();
  const workspace = useRef<HTMLDivElement>(null);
  const restoreCanvasFocus = useRef(false);
  const root = opened.graph;
  const commitIndex = commits.findIndex(({ id }) => id === commitId);
  const undoCommit = commitIndex > 0 ? commits[commitIndex - 1] : undefined;
  const redoCommit = commitIndex >= 0 ? commits[commitIndex + 1] : undefined;
  const behindTip = commitId !== tip;
  const graph = graphAtPath(root, path);
  const output = outputTarget(root, preferredOutput);
  const inputs = graphInputs(root);
  const lookup = useMemo(() => paletteFunctions(functions), [functions]);
  const selectedNode =
    selection.size === 1
      ? graph.nodes.find((node) => selection.has(node.name))
      : undefined;

  function select(nodes: Set<string>) {
    setSelection(nodes);
    setSelectedEdge(null);
  }

  function navigate(next: string[]) {
    restoreCanvasFocus.current = true;
    setPath(next);
    select(new Set());
    setSource(null);
  }

  useEffect(() => {
    if (!restoreCanvasFocus.current) return;
    restoreCanvasFocus.current = false;
    workspace.current
      ?.querySelector<HTMLElement>('[data-flow-canvas] [role=region]')
      ?.focus();
  }, [path, palette]);

  function closePalette() {
    if (palette === 'quick') restoreCanvasFocus.current = true;
    setPalette(null);
  }

  function deleteSelection() {
    if (activity) return;
    if (selectedEdge) change(disconnect(graph, selectedEdge));
    else {
      const nodes = graph.nodes.filter((node) => selection.has(node.name));
      if (!nodes.length) return;
      change(nodes.reduce(removeNode, graph));
    }
    select(new Set());
    setSource(null);
  }

  function renameSelection(name: string) {
    if (!selectedNode || activity) return;
    setError('');
    try {
      const next = renameNode(graph, selectedNode, name);
      const renamed = next.nodes[graph.nodes.indexOf(selectedNode)];
      change(next);
      select(new Set([renamed.name]));
      if (source?.end.node === selectedNode.name)
        setSource({ ...source, end: { ...source.end, node: renamed.name } });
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
        if (RUN_FINISHED.has(next.status)) {
          setRunId(null);
          setHistoryVersion((version) => version + 1);
        }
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

  useEffect(() => {
    if (!target || !showHistory) return;
    let cancelled = false;
    setHistoryLoading(true);
    void api.history(target).then((entries) => {
      if (!cancelled) setHistory(entries);
    }).catch((error) => {
      if (!cancelled) setError(`Failed to load execution history: ${message(error)}`);
    }).finally(() => {
      if (!cancelled) setHistoryLoading(false);
    });
    return () => { cancelled = true; };
  }, [api, target, showHistory, historyVersion]);

  async function loadExecution(entry: Execution) {
    setError('');
    setActivity('starting');
    try {
      const execution = await api.execution(entry.id);
      setRun(execution);
      setOverlay(true);
    } catch (error) {
      setError(`Failed to load execution: ${message(error)}`);
    } finally {
      setActivity(null);
    }
  }

  function change(next: Graph) {
    if (next === graph) return;
    setOpened({
      graph: replaceAtPath(root, path, deriveInterface(next, graph)),
      canonical: false,
    });
    setDirty(true);
    setPreview(undefined);
    setNotice('');
  }

  function paste() {
    if (!clipboard?.nodes.length) return;
    const pasted = pasteSelection(graph, clipboard);
    change(pasted.graph);
    select(pasted.selected);
  }

  function addNodes(types: string[], at?: { x: number; y: number }) {
    if (activity) return;
    const nodes = [...graph.nodes];
    const added = new Set<string>();
    for (const type of types) {
      const fn = lookup.get(type);
      if (!fn) continue;
      const name = nextName({ ...graph, nodes }, type);
      added.add(name);
      const field =
        type === 'graphProp'
          ? 'propName'
          : ['graphInput', 'graphOutput'].includes(type)
            ? 'portName'
            : null;
      nodes.push({
        name,
        type,
        meta: at ?? nextNodePosition(nodes),
        inputs: fn.inputs,
        outputs: fn.outputs,
        props: [
          ...fn.props
            .filter((prop) => prop.name !== field)
            .map((prop) => ({
              name: prop.name,
              type: prop.type,
              value: prop.default ?? null,
            })),
          ...(field ? [{ name: field, type: 'string', value: name }] : []),
        ],
      });
    }
    if (!added.size) return;
    change({ ...graph, nodes });
    select(added);
    if (palette === 'quick') closePalette();
  }

  function portClick(end: EdgeEndpoint, output: boolean) {
    setError('');
    if (!source || source.output === output) {
      setSource(source && samePort(source.end, end) ? null : { end, output });
      return;
    }
    try {
      change(
        output
          ? connect(graph, end, source.end)
          : connect(graph, source.end, end),
      );
      setSource(null);
    } catch (error) {
      setError(message(error));
    }
  }

  async function save() {
    setActivity('saving');
    setError('');
    try {
      const name = root.name.trim() || 'Untitled flow';
      const destination = target ?? (await api.createStore(scopeId, name));
      setTarget(destination);
      const snapshot = { ...root, name };
      const id = await api.save(destination, flow, snapshot, commitId);
      setOpened({ graph: snapshot, canonical: false });
      setTip(id);
      setCommitId(id);
      setDirty(false);
      setNotice('Draft saved');
      onSaved(destination, { graph: snapshot, canonical: false, commitId: id });
    } catch (error) {
      setError(message(error));
    } finally {
      setActivity(null);
    }
  }

  const autoSaveGraph = useEffectEvent(() => {
    lastAutoSave.current = root;
    void save();
  });

  useEffect(() => {
    if (!autoSave || !target || !dirty || activity || lastAutoSave.current === root) return;
    const timer = setTimeout(autoSaveGraph, 1000);
    return () => clearTimeout(timer);
  }, [autoSave, target, dirty, activity, root]);

  useEffect(() => {
    if (!target || !tip) return;
    let ignore = false;
    setLoadingCommits(true);
    setCommitError('');
    void api.commits(target, tip).then((history) => {
      if (!ignore) setCommits(history);
    }).catch((error) => {
      if (!ignore) setCommitError(message(error));
    }).finally(() => {
      if (!ignore) setLoadingCommits(false);
    });
    return () => { ignore = true; };
  }, [api, target, tip]);

  async function visitCommit(commit: Commit) {
    if (!target || activity || loadingCommits || commit.id === commitId) return;
    setActivity('traveling');
    setError('');
    try {
      const graph = await api.commitSnapshot(target, commit);
      setOpened({ graph, canonical: false });
      setCommitId(commit.id);
      setDirty(false);
      setPreview(undefined);
      setPreferredOutput(undefined);
      setInput(undefined);
      setRunId(null);
      setRun(null);
      setNotice('');
      navigate([]);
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
      const payload = runInputs(root, input ?? '{}');
      setRun(null);
      setOverlay(true);
      setRunId(
        await api.run(
          target ?? { scopeId },
          flow,
          opened,
          payload,
          output,
        ),
      );
    } catch (error) {
      setError(
        error instanceof SyntaxError
          ? 'Run inputs are not valid JSON.'
          : message(error),
      );
    } finally {
      setActivity(null);
    }
  }

  async function evaluateOutput(node: string | undefined) {
    setActivity('previewing');
    setError('');
    setPreview(undefined);
    try {
      const value = await previewFlow(root, functions, node, runInputs(root, input ?? '{}'));
      if (node) setPreview({ node, value });
    } catch (error) {
      const detail = error instanceof SyntaxError ? 'Run inputs are not valid JSON.' : message(error);
      if (node) setPreview({ node, error: detail });
      else setError(detail);
    } finally {
      setActivity(null);
    }
  }

  return (
    <div
      ref={workspace}
      className='flex min-h-0 flex-1 flex-col'
      onCopy={(event) => {
        if (!activity && !isTextEditor(event.target) && selection.size) {
          event.preventDefault();
          setClipboard(copySelection(graph, selection));
        }
      }}
      onPaste={(event) => {
        if (!activity && !isTextEditor(event.target) && clipboard?.nodes.length) {
          event.preventDefault();
          paste();
        }
      }}
      onKeyDown={(event) => {
        if (
          activity ||
          !(event.target instanceof Element) ||
          isTextEditor(event.target)
        )
          return;
        const key = event.key.toLowerCase();
        const mod = event.ctrlKey || event.metaKey;
        const inCanvas = event.target.closest('[data-flow-canvas]');
        if (key === 'escape') {
          setSource(null);
          closePalette();
          return;
        }
        if (key === 'tab' && inCanvas && !event.shiftKey && !palette) {
          event.preventDefault();
          setPalette('quick');
          return;
        }
        if (mod && (key === 'z' || key === 'y')) {
          const commit = key === 'y' || event.shiftKey ? redoCommit : undoCommit;
          if (commit && !loadingCommits) {
            event.preventDefault();
            void visitCommit(commit);
          }
        } else if (key === 'delete' || key === 'backspace') {
          event.preventDefault();
          deleteSelection();
        } else if (mod && key === 'a') {
          event.preventDefault();
          select(new Set(graph.nodes.map(({ name }) => name)));
        } else if (mod && key === 'c') {
          event.preventDefault();
          setClipboard(copySelection(graph, selection));
        } else if (mod && key === 'v' && clipboard?.nodes.length) {
          event.preventDefault();
          paste();
        } else if (mod && key === 'd' && selection.size) {
          event.preventDefault();
          const pasted = pasteSelection(
            graph,
            copySelection(graph, selection),
          );
          change(pasted.graph);
          select(pasted.selected);
        } else if (key === 'l' && !mod) {
          event.preventDefault();
          change(layoutSelection(graph, selection));
        } else if (key === 'c' && event.shiftKey && !mod) {
          event.preventDefault();
          const result = collapseSelection(graph, selection);
          if (result) {
            change(result.graph);
            select(new Set([result.name]));
          }
        } else if (key === 'enter' && inCanvas && selectedNode?.nodes) {
          event.preventDefault();
          navigate([...path, selectedNode.name]);
        } else if (key === 'u' && path.length && !mod) {
          event.preventDefault();
          navigate(path.slice(0, -1));
        }
      }}
    >
      <PluginToolbar>
        <label className='flex min-w-0 items-center gap-2 text-xs'>
          Flow name
          <input
            className='min-w-0 rounded border border-input bg-background px-2 py-1'
            value={root.name}
            disabled={!!activity}
            onChange={(event) => {
              setOpened({
                graph: { ...root, name: event.target.value },
                canonical: false,
              });
              setDirty(true);
            }}
          />
        </label>
        <label className='flex min-w-0 items-center gap-2 text-xs'>
          Add node
          <select
            aria-label='Add node'
            className={nativeSelectClass}
            value=''
            disabled={!functions.length || !!activity}
            onChange={(event) => addNodes([event.target.value])}
          >
            <option value=''>
              {functions.length
                ? 'Choose a function'
                : 'No functions available'}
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
          onClick={() => setPalette(palette ? null : 'open')}
        >
          Node palette
        </Button>
        <Button
          size='sm'
          variant='outline'
          onClick={() => void save()}
          disabled={(!dirty && !behindTip) || !!activity || (!target && !scopeId)}
        >
          {activity === 'saving' ? 'Saving…' : 'Save draft'}
        </Button>
        {target && (
          <>
            <Button size='sm' variant='outline' aria-pressed={autoSave}
              onClick={() => { lastAutoSave.current = null; setAutoSave(!autoSave); }}>
              Autosave
            </Button>
            <Button size='sm' variant='outline' disabled={!undoCommit || !!activity || loadingCommits}
              onClick={() => { if (undoCommit) void visitCommit(undoCommit); }}>
              Undo commit
            </Button>
            <Button size='sm' variant='outline' disabled={!redoCommit || !!activity || loadingCommits}
              onClick={() => { if (redoCommit) void visitCommit(redoCommit); }}>
              Redo commit
            </Button>
            <Button size='sm' variant='outline' aria-pressed={showCommits} onClick={() => setShowCommits(!showCommits)}>
              Commit timeline
            </Button>
          </>
        )}
        <Button
          size='sm'
          variant='outline'
          onClick={() => void evaluateOutput(output)}
          disabled={!!activity || !root.nodes.length}
        >
          {activity === 'previewing' ? 'Evaluating…' : 'Preview locally'}
        </Button>
        <Button
          size='sm'
          onClick={() => void start()}
          disabled={!!activity || !!runId || !root.nodes.length || (!target && !scopeId)}
        >
          {activity === 'starting' ? 'Starting…' : 'Run on server'}
        </Button>
        {target && (
          <Button size='sm' variant='outline' aria-pressed={showHistory} onClick={() => setShowHistory(!showHistory)}>
            Execution history
          </Button>
        )}
        <Button
          size='sm'
          variant='outline'
          onClick={() => {
            const url = URL.createObjectURL(
              new Blob([JSON.stringify(root, null, 2)], {
                type: 'application/json',
              }),
            );
            const link = document.createElement('a');
            link.href = url;
            link.download = `${root.name.trim() || 'flow'}.json`;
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
      {showCommits && (
        <section aria-label='Commit timeline' className='max-h-44 shrink-0 overflow-auto border-b border-border px-3 py-2 text-xs'>
          {loadingCommits ? <p role='status'>Loading commits…</p>
            : commitError ? <p role='alert'>{commitError}</p>
            : !commits.length && <p>No saved commits.</p>}
          {behindTip && <p>Saving from this snapshot will start a new line of history.</p>}
          <ul className='space-y-1'>
            {[...commits].reverse().map((commit) => (
              <li key={commit.id}>
                <Button size='sm' variant='ghost' aria-pressed={commit.id === commitId}
                  className='h-auto w-full flex-col items-start gap-0 whitespace-normal py-1 text-left [overflow-wrap:anywhere]'
                  disabled={!!activity || loadingCommits} title={commit.id}
                  onClick={() => void visitCommit(commit)}>
                  <span>{commit.message ?? 'Unnamed commit'}</span>
                  <span className='text-muted-foreground'>
                    {new Date(commit.date).toLocaleString()} · {commit.id.slice(0, 7)}
                  </span>
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {!!path.length && (
        <nav aria-label='Graph path' className='flex items-center gap-1 px-2'>
          {['Root', ...path].map((label, index) => (
            <Button
              key={index}
              variant='ghost'
              size='sm'
              onClick={() => navigate(path.slice(0, index))}
            >
              {label}
            </Button>
          ))}
        </nav>
      )}
      {palette && (
        <NodePalette
          key={palette}
          functions={lookup}
          quick={palette === 'quick'}
          onAdd={(type) => addNodes([type])}
          onLoadAll={() => addNodes(functions.map(typeOf))}
          onClose={closePalette}
        />
      )}
      {output && (
        <label className='flex items-center gap-2 px-3 py-1 text-xs'>
          Output target
          <select
            aria-label='Output target'
            className={nativeSelectClass}
            value={output}
            disabled={!!activity}
            onChange={(event) => setPreferredOutput(event.target.value)}
          >
            {root.nodes.filter(({ type }) => type === 'graphOutput').map((node) => (
              <option key={node.name} value={node.name}>{authoredName(node)}</option>
            ))}
          </select>
        </label>
      )}
      {(root.nodes.some(({ type }) => type === 'graphInput') || !!root.inputs?.length) && (
        <label className='flex items-center gap-2 px-3 py-2 text-xs'>
          Run inputs (JSON)
          <input
            className='min-w-0 flex-1 rounded border border-input bg-background px-2 py-1 font-mono'
            value={input ?? JSON.stringify(inputs)}
            disabled={!!activity}
            onChange={(event) => {
              setInput(event.target.value);
              setPreview(undefined);
            }}
          />
        </label>
      )}
      {error && <PluginErrorState message={error} />}
      {preview && (
        <section aria-label='Local preview result' className='border-b border-border px-3 py-2 text-xs'>
          <h3 className='font-medium'>Local preview: {preview.node}</h3>
          <pre role={preview.error ? 'alert' : undefined} className='max-h-24 overflow-auto whitespace-pre-wrap'>
            {preview.error ?? (preview.value === undefined ? 'No output' : JSON.stringify(preview.value, null, 2))}
          </pre>
        </section>
      )}
      {source && (
        <div className='flex items-center justify-between px-3 py-1 text-xs text-muted-foreground'>
          Choose a matching {source.output ? 'input' : 'output'} for{' '}
          {source.end.node}.{source.end.port}.
          <Button variant='ghost' size='sm' onClick={() => setSource(null)}>
            Cancel
          </Button>
        </div>
      )}
      {(runId || run) && (
        <RunDetails
          key={runId ?? run?.id} run={run} overlay={overlay} animate={animate}
          onOverlay={() => setOverlay(!overlay)}
          onAnimate={() => setAnimate(!animate)}
          onClear={() => { setRunId(null); setRun(null); }}
        />
      )}
      {showHistory && target && (
        <RunHistory
          history={history} loading={historyLoading} busy={!!activity || !!runId}
          selected={run?.id} onSelect={(entry) => void loadExecution(entry)}
          onRefresh={() => setHistoryVersion((version) => version + 1)}
        />
      )}
      {graph.nodes.length === 0 && (
        <PluginEmptyState title='This flow has no nodes'>
          Choose a function to add the first node.
        </PluginEmptyState>
      )}
      <div className='@container flex min-h-0 flex-1 overflow-auto'>
        <div className='flex min-h-0 min-w-0 flex-1 flex-col @2xl:flex-row'>
          <FlowsCanvas
            key={JSON.stringify(path)}
            graph={graph}
            functions={lookup}
            selected={selection}
            selectedEdge={selectedEdge}
            source={source}
            outputTarget={!path.length ? output : undefined}
            steps={overlay && !path.length ? run?.nodes : undefined}
            animateFlow={animate}
            onSelect={select}
            onSelectEdge={(key) => {
              setSelection(new Set());
              setSelectedEdge(key);
            }}
            onMove={(names, dx, dy) => {
              if (!activity) change(moveSelection(graph, names, dx, dy));
            }}
            onAdd={(type, at) => addNodes([type], at)}
            onConnect={(from, to) => {
              if (activity) return;
              try {
                change(connect(graph, from, to));
                setError('');
              } catch (error) {
                setError(message(error));
              }
              setSource(null);
            }}
            onPort={(end, output) => {
              if (!activity) portClick(end, output);
            }}
          />
          {!!graph.nodes.length && (
            <FlowDetails
              graph={graph}
              node={selectedNode}
              definitions={
                selectedNode
                  ? (lookup.get(selectedNode.type)?.props ??
                    graph.definitions?.find(
                      (definition) =>
                        `${definition.category}:${definition.name}` ===
                          selectedNode.type ||
                        `${definition.category}/${definition.name}` ===
                          selectedNode.type,
                    )?.props ??
                    [])
                  : []
              }
              disabled={!!activity}
              outputPreview={!path.length && selectedNode?.type === 'graphOutput' ? {
                result: preview?.node === selectedNode.name ? preview : undefined,
                refresh: () => void evaluateOutput(selectedNode.name),
              } : undefined}
              onRename={renameSelection}
              onProperty={(prop, value) => {
                if (selectedNode && !activity)
                  change(
                    setNodeProperty(graph, selectedNode.name, prop, value),
                  );
              }}
              onDeleteNode={deleteSelection}
              onDeleteEdge={(key) => {
                if (!activity) change(disconnect(graph, key));
              }}
            />
          )}
        </div>
      </div>
      <footer
        aria-label='Graph status'
        className='border-t border-border p-2 text-xs text-muted-foreground'
      >
        {graph.nodes.length} nodes · {graph.edges.length} edges ·{' '}
        {selection.size} selected
        <span className='ml-2'>
          Tab insert · L layout selection · Shift+C subnet · Enter/U navigate ·
          Shift+drag select · Ctrl/⌘+A/C/V/D · Delete selection
        </span>
      </footer>
    </div>
  );
}
