import { Button } from '@constructive-io/ui/button';
import { Input } from '@constructive-io/ui/input';
import { Kbd } from '@constructive-io/ui/kbd';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@constructive-io/ui/select';
import { Textarea } from '@constructive-io/ui/textarea';
import { EmptyState, TooltipIconButton } from '@constructive-io/ui/workspace-kit';
import type { EdgeEndpoint, Graph, Node } from '@fbp/types';
import { ChevronRight, CornerDownRight, History, Play, Plus, Redo2, Square, Trash2, Undo2, Workflow, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';

import {
  collapseSelection,
  copySelection,
  deriveInterface,
  graphAtPath,
  layoutSelection,
  moveSelection,
  nodePorts,
  pasteSelection,
  replaceAtPath,
} from './canvas-model';
import { floatFrom, Notice, Sheet, type Side, Swap } from './floating';
import { FlowActions } from './flow-actions';
import { FlowDetails, NodeName, UUID } from './flow-details';
import {
  type Commit,
  type createFlowsApi,
  errorMessage,
  type Flow,
  type FunctionDefinition,
  type OpenFlow,
  type Step,
  type Store,
} from './flows-api';
import { FlowsCanvas } from './flows-canvas';
import {
  authoredName,
  boundaryField,
  connect,
  disconnect,
  nextName,
  nextNodePosition,
  removeNode,
  renameNode,
  samePort,
  setNodeProperty,
} from './graph-model';
import { PastRuns, Versions } from './history';
import { AddNode, paletteFunctions, typeOf } from './node-palette';
import { duration, type FlowRun, RunDetails, RunIcon } from './run-details';
import {
  durationMs,
  emptyFlowInput,
  graphInputs,
  mergeSteps,
  missingInput,
  outputTarget,
  previewFlow,
  RUN_FINISHED,
  runInputs,
  stepGraph,
  stepsAt,
  wireValues,
} from './run-model';
import { rebase } from './version-model';

type Document = OpenFlow & { path: string[] };
type SheetName = 'node' | 'run' | 'runs' | 'versions' | 'options' | 'preview' | 'shortcuts' | 'database';

export const UNTITLED = 'Untitled flow';
const SHORTCUTS = [
  ['Add a node', 'Tab'],
  ['Select an area', 'Shift drag'],
  ['Select all', '⌘A'],
  ['Copy, paste', '⌘C  ⌘V'],
  ['Duplicate', '⌘D'],
  ['Delete', '⌫'],
  ['Undo, redo', '⌘Z  ⇧⌘Z'],
  ['Arrange', 'L'],
  ['Group', '⇧C'],
  ['Open a group', '↵'],
  ['Leave a group', 'U'],
];

function isTextEditor(target: EventTarget) {
  return target instanceof Element && !!target.closest('input, textarea, select, [contenteditable="true"]');
}

export function FlowWorkspace({
  api,
  store,
  databaseId,
  flow,
  initial,
  functions,
  onStatus,
  onSaved,
  onDelete,
}: {
  api: ReturnType<typeof createFlowsApi>;
  store?: Store;
  /** The database that a new flow is saved to. Empty when the project has none. */
  databaseId: string;
  flow?: Flow;
  initial: OpenFlow;
  functions: FunctionDefinition[];
  onStatus: (status: { name: string; edited: boolean }) => void;
  onSaved: (store: Store) => void;
  onDelete: () => void;
}) {
  const [timeline, setTimeline] = useState<{
    past: Document[];
    doc: Document;
    future: Document[];
    edit?: string;
  }>({ past: [], doc: { ...initial, path: [] }, future: [] });
  const [saved, setSaved] = useState(store && initial);
  const [saving, setSaving] = useState(false);
  const [autoSave, setAutoSave] = useState(false);
  const lastAutoSave = useRef<Graph>(null);
  /** The version each stored graph is. Showing a version as it is, also by undo, is not an edit. */
  const [stored] = useState(
    () => new WeakMap<Graph, string | undefined>(store ? [[initial.graph, initial.commitId]] : []),
  );
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  const [source, setSource] = useState<{ end: EdgeEndpoint; output: boolean } | null>(null);
  const [clipboard, setClipboard] = useState<ReturnType<typeof copySelection> | null>(null);
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [sheet, setSheet] = useState<SheetName | null>(null);
  const [side, setSide] = useState<Side>('end');
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  const [runId, setRunId] = useState<string | null>(null);
  const [stopping, setStopping] = useState('');
  const [run, setRun] = useState<FlowRun | null>(null);
  /** The last result of each step, over all runs. */
  const [results, setResults] = useState<Map<string, Step>>();
  /** The step that waits for a yes, because it acts outside the flow. */
  const [confirming, setConfirming] = useState<string>();
  const [shown, setShown] = useState<{ node: string; card: DOMRect }>();
  const [overlay, setOverlay] = useState(true);
  const [animate, setAnimate] = useState(true);
  const [input, setInput] = useState<string>();
  const [preferredOutput, setPreferredOutput] = useState<string>();
  const [preview, setPreview] = useState<{ node: string; value?: unknown; error?: string }>();
  const [database, setDatabase] = useState('');
  const [afterDatabase, setAfterDatabase] = useState<'save' | 'run' | 'step'>('save');
  const workspace = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLDivElement>(null);

  const { doc } = timeline;
  const { graph: root, path } = doc;
  const name = root.name.trim() || UNTITLED;
  const graph = graphAtPath(root, path);
  const unsaved = root !== saved?.graph;
  const atVersion = stored.has(root) && stored.get(root) === doc.commitId;
  const edited = unsaved && !!timeline.past.length;
  const targetDatabase = store?.databaseId || databaseId || (UUID.test(database.trim()) ? database.trim() : '');
  const output = outputTarget(root, preferredOutput);
  const outputs = root.nodes.filter(({ type }) => type === 'graphOutput');
  const hasInputs = root.nodes.some(({ type }) => type === 'graphInput') || !!root.inputs?.length;
  const running = starting || (!!runId && !(run && RUN_FINISHED.has(run.status)));
  const lookup = useMemo(() => paletteFunctions(functions), [functions]);
  const selectedNode =
    selection.size === 1 ? graph.nodes.find((node) => selection.has(node.name)) : undefined;
  const pathKey = JSON.stringify(path);

  const reportStatus = useEffectEvent(onStatus);
  useEffect(() => reportStatus({ name, edited }), [name, edited]);

  function canvas() {
    return workspace.current?.querySelector<HTMLElement>('[data-flow-canvas] [role=region]') ?? null;
  }

  const shownPath = useRef(pathKey);
  useEffect(() => {
    if (shownPath.current === pathKey) return;
    shownPath.current = pathKey;
    canvas()?.focus({ preventScroll: true });
  }, [pathKey]);

  /** Edits that share an `edit` key, such as typing in one field, undo in one step. */
  function open(next: Document, edit?: string) {
    setTimeline({
      past: edit && edit === timeline.edit ? timeline.past : [...timeline.past, doc],
      doc: next,
      future: [],
      edit,
    });
    setPreview(undefined);
  }

  function change(next: Graph, edit?: string) {
    if (next === graph) return;
    open(
      { ...doc, graph: replaceAtPath(root, path, deriveInterface(next, graph)), canonical: false },
      edit,
    );
  }

  function undo() {
    const previous = timeline.past.at(-1);
    if (!previous) return;
    setTimeline({
      past: timeline.past.slice(0, -1),
      doc: previous,
      future: [doc, ...timeline.future],
    });
    setPreview(undefined);
  }

  function redo() {
    const [next, ...future] = timeline.future;
    if (!next) return;
    setTimeline({ past: [...timeline.past, doc], doc: next, future });
    setPreview(undefined);
  }

  function select(nodes: Set<string>) {
    setSelection(nodes);
    setSelectedEdge(null);
    setConfirming(undefined);
    if (sheet === 'node' && nodes.size !== 1) setSheet(null);
  }

  function navigate(next: string[]) {
    setTimeline({ ...timeline, doc: { ...doc, path: next }, edit: undefined });
    select(new Set());
    setSource(null);
  }

  function attempt(action: () => void) {
    setError('');
    try {
      action();
    } catch (error) {
      setError(errorMessage(error));
    }
  }

  function deleteSelection() {
    if (selectedEdge) change(disconnect(graph, selectedEdge));
    else {
      const nodes = graph.nodes.filter((node) => selection.has(node.name));
      if (!nodes.length) return;
      change(nodes.reduce(removeNode, graph));
    }
    select(new Set());
    setSource(null);
    canvas()?.focus({ preventScroll: true });
  }

  function renameSelection(name: string) {
    if (!selectedNode) return;
    attempt(() => {
      const next = renameNode(graph, selectedNode, name);
      const renamed = next.nodes[graph.nodes.indexOf(selectedNode)];
      change(next);
      setSelection(new Set([renamed.name]));
      if (source?.end.node === selectedNode.name)
        setSource({ ...source, end: { ...source.end, node: renamed.name } });
    });
  }

  function paste(copied: ReturnType<typeof copySelection>) {
    const pasted = pasteSelection(graph, copied);
    change(pasted.graph);
    select(pasted.selected);
  }

  function addNodes(types: string[], at?: { x: number; y: number }) {
    const nodes = [...graph.nodes];
    const added = new Set<string>();
    let last = selectedNode?.name;
    for (const type of types) {
      const fn = lookup.get(type);
      if (!fn) continue;
      const name = nextName({ ...graph, nodes }, type);
      added.add(name);
      const meta = at ?? nextNodePosition(nodes, last);
      last = name;
      const field =
        type === 'graphProp'
          ? 'propName'
          : ['graphInput', 'graphOutput'].includes(type)
            ? 'portName'
            : null;
      nodes.push({
        name,
        type,
        meta,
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
    setAdding(false);
    if (!added.size) return;
    change({ ...graph, nodes });
    select(added);
  }

  function portClick(end: EdgeEndpoint, output: boolean) {
    if (!source || source.output === output) {
      setSource(source && samePort(source.end, end) ? null : { end, output });
      return;
    }
    attempt(() => {
      change(output ? connect(graph, end, source.end) : connect(graph, source.end, end));
      setSource(null);
    });
  }

  /** Moves the canvas only when the card covers the node. */
  function showNode(name: string) {
    requestAnimationFrame(() => {
      const card = area.current?.querySelector('[aria-label="Node settings"]');
      if (card) setShown({ node: name, card: card.getBoundingClientRect() });
    });
  }

  /** Opens the card away from the node. */
  function openNode(name: string, element: HTMLElement) {
    if (area.current && sheet !== 'node') {
      const box = area.current.getBoundingClientRect();
      const node = element.getBoundingClientRect();
      const wide = box.width >= 672;
      const start = wide
        ? node.left + node.width / 2 > box.left + box.width / 2
        : node.top + node.height / 2 > box.top + box.height / 2;
      setSide(start ? 'start' : 'end');
    }
    setSheet('node');
    showNode(name);
  }

  function show(next: SheetName) {
    setSide('end');
    setSheet(next);
  }

  function endQuestion() {
    setConfirming(undefined);
    canvas()?.focus({ preventScroll: true });
  }

  function closeSheet() {
    setConfirming(undefined);
    setSheet(null);
    canvas()?.focus({ preventScroll: true });
  }

  async function save() {
    if (saving) return;
    if (!targetDatabase) {
      setAfterDatabase('save');
      show('database');
      return;
    }
    setSaving(true);
    setError('');
    try {
      // The flow list shows a store's name, unless the store has published flows.
      const destination = !store
        ? await api.createStore(targetDatabase, name)
        : !flow && store.name !== name
          ? await api.renameStore(store, name)
          : store;
      onSaved(destination);
      const snapshot = root.name.trim() ? root : { ...root, name };
      const base = doc.commitId;
      const commitId = await api.save(destination, flow, snapshot, base);
      setTimeline((current) => ({
        ...current,
        past: rebase(current.past, base, commitId),
        doc: {
          ...current.doc,
          commitId,
          canonical: false,
          graph: current.doc.graph === root ? snapshot : current.doc.graph,
        },
        future: rebase(current.future, base, commitId),
        edit: undefined,
      }));
      stored.set(snapshot, commitId);
      setSaved({ graph: snapshot, canonical: false, commitId });
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  const autoSaveGraph = useEffectEvent(() => {
    lastAutoSave.current = root;
    void save();
  });

  useEffect(() => {
    if (!autoSave || !unsaved || saving || atVersion || lastAutoSave.current === root) return;
    const timer = setTimeout(autoSaveGraph, 1000);
    return () => clearTimeout(timer);
  }, [autoSave, unsaved, saving, root]);

  async function visitCommit(commit: Commit) {
    if (!store || commit.id === doc.commitId) return;
    setError('');
    try {
      const graph =
        saved?.commitId === commit.id ? saved.graph : await api.commitSnapshot(store, commit);
      stored.set(graph, commit.id);
      open({ graph, canonical: false, commitId: commit.id, path: [] });
      select(new Set());
      setPreferredOutput(undefined);
      setInput(undefined);
      setRunId(null);
      setRun(null);
      setResults(undefined);
    } catch (error) {
      setError(errorMessage(error));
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
        setResults((last) => mergeSteps(last, next.nodes));
        if (RUN_FINISHED.has(next.status)) setRunId(null);
        else timeout = setTimeout(() => void poll(id), 1200);
      } catch (error) {
        if (!cancelled) {
          setError(errorMessage(error));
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

  /** Runs the flow, or one step and the steps it needs. */
  async function start(step?: Node, confirmed = false) {
    if (running) return;
    let payload: Record<string, unknown>;
    try {
      payload = runInputs(root, input ?? '{}');
    } catch (error) {
      setError(error instanceof SyntaxError ? 'The run inputs are not valid JSON.' : errorMessage(error));
      return;
    }
    const target = step ? (path[0] ?? step.name) : output;
    const empty = target && emptyFlowInput(root, target, payload);
    if (empty) {
      setError(`Enter a value for ${empty} first.`);
      return;
    }
    let next: OpenFlow = { ...doc, graph: wireValues(root, lookup) };
    if (step) {
      const [port] = nodePorts(graph, step, lookup.get(step.type)).outputs;
      const part = stepGraph(root, path, step.name, port?.name ?? 'value');
      const missing = missingInput(part, lookup);
      if (missing) {
        setError(`Enter ${missing.port} in ${missing.node} first.`);
        return;
      }
      if (!confirmed && actsOutside(part)) {
        setConfirming(step.name);
        return;
      }
      next = { ...doc, graph: wireValues(part, lookup), canonical: false };
    }
    if (!targetDatabase) {
      setAfterDatabase(step ? 'step' : 'run');
      show('database');
      return;
    }
    setError('');
    setStarting(true);
    setRun(null);
    setOverlay(true);
    try {
      setRunId(await api.run(store ?? { databaseId: targetDatabase }, flow, next, payload, target));
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setStarting(false);
    }
  }

  function actsOutside({ nodes }: Pick<Graph, 'nodes'>): boolean {
    return nodes.some((node) => lookup.get(node.type)?.volatile || (node.nodes && actsOutside({ nodes: node.nodes })));
  }

  async function stop(id: string) {
    setError('');
    setStopping(id);
    try {
      await api.cancel(id);
    } catch (error) {
      setStopping('');
      setError(`Could not stop this run. ${errorMessage(error)}`);
    }
  }

  async function evaluateOutput(node: string | undefined) {
    setError('');
    try {
      const value = await previewFlow(wireValues(root, lookup), functions, node, runInputs(root, input ?? '{}'));
      if (node) setPreview({ node, value });
    } catch (error) {
      const detail = error instanceof SyntaxError ? 'The run inputs are not valid JSON.' : errorMessage(error);
      if (node) setPreview({ node, error: detail });
      else setError(detail);
    }
  }

  function exportJson() {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(root, null, 2)], { type: 'application/json' }),
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = `${root.name.trim() || 'flow'}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const target = event.target as Element;
    // React also sends keys from open menus here, although they render outside this element.
    if (!event.currentTarget.contains(target) || isTextEditor(target)) return;
    const key = event.key.toLowerCase();
    const mod = event.ctrlKey || event.metaKey;
    if (key === 'escape') {
      setSource(null);
      closeSheet();
      return;
    }
    if (mod && (key === 'z' || key === 'y')) {
      event.preventDefault();
      canvas()?.focus({ preventScroll: true });
      if (key === 'y' || event.shiftKey) redo();
      else undo();
      return;
    }
    if (target !== canvas() && !target.closest('[data-flow-node], [data-flow-edge]')) return;
    if (key === 'tab' && !event.shiftKey) {
      event.preventDefault();
      setAdding(true);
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
      paste(clipboard);
    } else if (mod && key === 'd' && selection.size) {
      event.preventDefault();
      paste(copySelection(graph, selection));
    } else if (key === 'l' && !mod) {
      event.preventDefault();
      change(layoutSelection(graph, selection, lookup));
    } else if (key === 'c' && event.shiftKey && !mod) {
      event.preventDefault();
      const result = collapseSelection(graph, selection, lookup);
      if (result) {
        change(result.graph);
        select(new Set([result.name]));
      }
    } else if (key === 'enter' && selectedNode?.nodes) {
      event.preventDefault();
      navigate([...path, selectedNode.name]);
    } else if (key === 'u' && path.length && !mod) {
      event.preventDefault();
      navigate(path.slice(0, -1));
    }
  }

  const runStatus = run?.status ?? 'running';
  const steps = [...(run?.nodes.values() ?? [])];
  const runLabel = !run || !RUN_FINISHED.has(runStatus)
    ? stopping && stopping === runId
      ? 'Stopping…'
      : steps.length
        ? `${steps.filter(({ status }) => status === 'completed').length} of ${steps.length} done`
        : 'Starting…'
    : runStatus === 'completed'
      ? `Finished in ${duration(durationMs(run.startedAt, run.completedAt))}`
      : runStatus === 'cancelled'
        ? 'Stopped'
        : 'Run failed';

  const card = sheet === 'node' ? selectedNode && (
    <Sheet
      key={`node:${side}`}
      label='Node settings'
      side={side}
      keepFocus
      title={
        <NodeName
          key={`${selectedNode.name}:${authoredName(selectedNode)}`}
          node={selectedNode}
          onRename={renameSelection}
        />
      }
      footer={
        confirming === selectedNode.name && (
          <>
            <p className='flex-1 text-pretty'>This can send messages or change data.</p>
            <Button size='xs' variant='ghost' autoFocus onClick={endQuestion}>
              Cancel
            </Button>
            <Button
              size='xs'
              onClick={() => {
                endQuestion();
                void start(selectedNode, true);
              }}
            >
              Run
            </Button>
          </>
        )
      }
      actions={
        <>
          {!boundaryField(selectedNode) && (
            <TooltipIconButton
              label='Run this step'
              extendHitArea={false}
              disabled={running}
              onClick={() => void start(selectedNode)}
            >
              <Play aria-hidden='true' className='size-3.5' />
            </TooltipIconButton>
          )}
          {selectedNode.nodes && (
            <TooltipIconButton
              label='Open group'
              extendHitArea={false}
              onClick={() => navigate([...path, selectedNode.name])}
            >
              <CornerDownRight aria-hidden='true' className='size-3.5' />
            </TooltipIconButton>
          )}
          <TooltipIconButton label='Delete node' extendHitArea={false} onClick={deleteSelection}>
            <Trash2 aria-hidden='true' className='size-3.5' />
          </TooltipIconButton>
        </>
      }
      onClose={closeSheet}
    >
      <FlowDetails
        key={selectedNode.name}
        graph={graph}
        node={selectedNode}
        fn={lookup.get(selectedNode.type)}
        steps={stepsAt(results, path)}
        received={
          path.length
            ? ((stepsAt(results, path.slice(0, -1))?.get(path.at(-1))?.input as Record<string, unknown>) ?? {})
            : graphInputs(root)
        }
        outputPreview={
          !path.length && selectedNode.type === 'graphOutput'
            ? {
                result: preview?.node === selectedNode.name ? preview : undefined,
                refresh: () => void evaluateOutput(selectedNode.name),
              }
            : undefined
        }
        onValue={({ name, type }, value) =>
          change(
            setNodeProperty(graph, selectedNode.name, { name, type: type ?? 'any' }, value),
            `${pathKey}:${selectedNode.name}:${name}`,
          )
        }
        onDeleteEdge={(key) => change(disconnect(graph, key))}
        onOpen={(name) => {
          select(new Set([name]));
          showNode(name);
          canvas()?.focus({ preventScroll: true });
        }}
      />
    </Sheet>
  ) : sheet === 'run' ? (
    <Sheet
      key='run'
      label='Run details'
      fixed
      title={run ? new Date(run.startedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'Run'}
      actions={
        store && (
          <TooltipIconButton label='Past runs' extendHitArea={false} onClick={() => show('runs')}>
            <History aria-hidden='true' className='size-3.5' />
          </TooltipIconButton>
        )
      }
      onClose={closeSheet}
    >
      <RunDetails
        key={run?.id}
        run={run}
        graph={root}
        overlay={overlay}
        animate={animate}
        onOverlay={setOverlay}
        onAnimate={setAnimate}
      />
    </Sheet>
  ) : sheet === 'runs' ? store && (
    <Sheet key='runs' label='Past runs' title='Past runs' fixed onClose={closeSheet}>
      <PastRuns
        api={api}
        store={store}
        onOpen={(entry) => {
          setRun({ ...entry, nodes: new Map() });
          setResults(undefined);
          setRunId(entry.id);
          setOverlay(true);
          show('run');
        }}
      />
    </Sheet>
  ) : sheet === 'versions' ? store && (
    <Sheet key='versions' label='Versions' title='Versions' fixed onClose={closeSheet}>
      <Versions
        api={api}
        store={store}
        tip={saved?.commitId}
        current={doc.commitId}
        onVisit={(commit) => void visitCommit(commit)}
      />
    </Sheet>
  ) : sheet === 'options' ? (
    <Sheet key='options' label='Inputs and output' title='Inputs and output' onClose={closeSheet}>
      <div className='space-y-3'>
        {!!outputs.length && (
          <div className='grid grid-cols-[4rem_minmax(0,1fr)] items-center gap-3'>
            <span className='text-muted-foreground'>Output</span>
            <Select value={output} onValueChange={setPreferredOutput}>
              <SelectTrigger size='sm' aria-label='Output' className='w-full min-w-0'>
                <SelectValue>{authoredName(outputs.find(({ name }) => name === output)!)}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {outputs.map((node) => (
                  <SelectItem key={node.name} value={node.name}>
                    {authoredName(node)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        {hasInputs && (
          <Textarea
            aria-label='Inputs (JSON)'
            className='font-mono text-xs'
            rows={5}
            spellCheck={false}
            value={input ?? JSON.stringify(graphInputs(root), null, 2)}
            onChange={(event) => {
              setInput(event.target.value);
              setPreview(undefined);
            }}
          />
        )}
      </div>
    </Sheet>
  ) : sheet === 'preview' ? preview && (
    <Sheet key='preview' label='Preview' title='Preview' onClose={closeSheet}>
      {preview.error ? (
        <p role='alert' className='whitespace-pre-wrap text-destructive [overflow-wrap:anywhere]'>
          {preview.error}
        </p>
      ) : preview.value === undefined ? (
        <p className='text-muted-foreground'>No output</p>
      ) : (
        <pre className='whitespace-pre-wrap [overflow-wrap:anywhere]'>
          {JSON.stringify(preview.value, null, 2)}
        </pre>
      )}
    </Sheet>
  ) : sheet === 'shortcuts' ? (
    <Sheet key='shortcuts' label='Keyboard shortcuts' title='Keyboard shortcuts' onClose={closeSheet}>
      <dl>
        {SHORTCUTS.map(([label, keys]) => (
          <div key={label} className='flex h-7 items-center justify-between gap-3'>
            <dt className='text-muted-foreground'>{label}</dt>
            <dd className='flex gap-1'>
              {keys.split('  ').map((key) => <Kbd key={key}>{key}</Kbd>)}
            </dd>
          </div>
        ))}
      </dl>
    </Sheet>
  ) : sheet === 'database' ? (
    <Sheet key='database' label='Database ID' title='Database ID' onClose={closeSheet}>
      <form
        className='flex gap-2'
        onSubmit={(event) => {
          event.preventDefault();
          if (!targetDatabase) return;
          closeSheet();
          void (afterDatabase === 'save' ? save() : start(afterDatabase === 'step' ? selectedNode : undefined, true));
        }}
      >
        <Input
          size='sm'
          autoFocus
          aria-label='Database ID'
          className='min-w-0 flex-1'
          value={database}
          onChange={(event) => setDatabase(event.target.value)}
        />
        <Button size='sm' type='submit' disabled={!targetDatabase}>
          {afterDatabase === 'save' ? 'Save' : 'Run'}
        </Button>
      </form>
    </Sheet>
  ) : null;

  return (
    <div
      ref={workspace}
      className='contents'
      onCopy={(event) => {
        if (isTextEditor(event.target) || !selection.size) return;
        event.preventDefault();
        setClipboard(copySelection(graph, selection));
      }}
      onPaste={(event) => {
        if (isTextEditor(event.target) || !clipboard?.nodes.length) return;
        event.preventDefault();
        paste(clipboard);
      }}
      onKeyDownCapture={(event) => {
        if (event.key !== 'Escape' || !confirming) return;
        event.stopPropagation();
        endQuestion();
      }}
      onKeyDown={onKeyDown}
    >
      {renaming && (
        <input
          autoFocus
          aria-label='Flow name'
          className='z-10 col-start-1 row-start-1 mx-1.5 h-7 self-center rounded-md bg-muted px-2 text-sm font-medium outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50'
          defaultValue={name}
          onFocus={(event) => event.currentTarget.select()}
          onBlur={(event) => {
            setRenaming(false);
            const next = event.currentTarget.value.trim();
            if (next && next !== name) open({ ...doc, graph: { ...root, name: next }, canonical: false });
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') event.currentTarget.value = name;
            if (event.key === 'Escape' || event.key === 'Enter') event.currentTarget.blur();
          }}
        />
      )}
      <div className='col-start-2 row-start-1 flex items-center gap-0.5 pr-1.5'>
        <FlowActions
          save={saving ? 'saving' : unsaved ? 'unsaved' : 'saved'}
          edited={edited}
          running={running}
          empty={!root.nodes.length}
          local={!store && !databaseId}
          options={!!outputs.length || hasInputs}
          saved={!!store}
          autoSave={autoSave}
          onSave={() => void save()}
          onRun={() => void start()}
          onPreview={() => {
            show('preview');
            void evaluateOutput(output);
          }}
          onRunOptions={() => show('options')}
          onRename={() => setRenaming(true)}
          onExport={exportJson}
          onAutoSave={() => {
            lastAutoSave.current = null;
            setAutoSave(!autoSave);
          }}
          onVersions={() => show('versions')}
          onRuns={() => show('runs')}
          onShortcuts={() => show('shortcuts')}
          onDelete={onDelete}
        />
      </div>

      <div
        ref={area}
        className='@container relative col-span-full row-start-2 overflow-hidden border-t border-border'
        onPointerDownCapture={(event) => {
          // A press on another node replaces the card. Leave its field first, so the name is kept.
          const field = document.activeElement;
          if (field instanceof HTMLInputElement && field !== event.target) field.blur();
        }}
      >
        <FlowsCanvas
          key={pathKey}
          graph={graph}
          functions={lookup}
          selected={selection}
          selectedEdge={selectedEdge}
          source={source}
          outputTarget={!path.length ? output : undefined}
          steps={overlay ? stepsAt(run?.nodes, path) : undefined}
          shown={shown}
          animateFlow={animate}
          toolbar={
            <>
              <AddNode
                open={adding}
                functions={lookup}
                finalFocus={canvas}
                onOpenChange={setAdding}
                onAdd={(type) => addNodes([type])}
                onAddAll={() => addNodes(functions.map(typeOf))}
              />
              <TooltipIconButton
                label='Undo'
                extendHitArea={false}
                disabled={!timeline.past.length}
                onClick={undo}
              >
                <Undo2 aria-hidden='true' className='size-3.5' />
              </TooltipIconButton>
              <TooltipIconButton
                label='Redo'
                extendHitArea={false}
                disabled={!timeline.future.length}
                onClick={redo}
              >
                <Redo2 aria-hidden='true' className='size-3.5' />
              </TooltipIconButton>
            </>
          }
          onOpen={openNode}
          onSelect={select}
          onSelectEdge={(key) => {
            select(new Set());
            setSelectedEdge(key);
          }}
          onMove={(names, dx, dy) => change(moveSelection(graph, names, dx, dy))}
          onAdd={(type, at) => addNodes([type], at)}
          onConnect={(from, to) => {
            attempt(() => change(connect(graph, from, to)));
            setSource(null);
          }}
          onPort={portClick}
        />

        {!graph.nodes.length && (
          <motion.div
            {...floatFrom(8)}
            className='pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 pb-10'
          >
            <EmptyState icon={Workflow} title='Create your first flow' description='Add a node, then connect inputs and outputs to build your workflow.' action={
              <Button size='sm' variant='outline' className='pointer-events-auto' onClick={() => setAdding(true)}>
                <Plus aria-hidden='true' />
                Add a node
              </Button>
            } />
          </motion.div>
        )}

        <div className='pointer-events-none absolute inset-x-2 top-2 z-10 flex flex-wrap items-start justify-center gap-1.5 *:pointer-events-auto'>
          {!!path.length && (
            <motion.nav
              {...floatFrom(-8)}
              aria-label='Group path'
              className='flex h-8 min-w-0 items-center rounded-lg bg-popover px-1 text-xs shadow-card-lg'
            >
              {[name, ...path].map((label, index) => (
                <span key={index} className='flex min-w-0 items-center'>
                  {!!index && <ChevronRight aria-hidden='true' className='size-3 shrink-0 text-muted-foreground' />}
                  <button
                    type='button'
                    aria-current={index === path.length || undefined}
                    className='h-6 cursor-pointer truncate rounded-md px-1.5 text-muted-foreground outline-none hover:bg-overlay-hover hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-current:font-medium aria-current:text-foreground'
                    onClick={() => navigate(path.slice(0, index))}
                  >
                    {label}
                  </button>
                </span>
              ))}
            </motion.nav>
          )}
          <AnimatePresence mode='popLayout'>
            {source ? (
              <motion.div
                key='source'
                {...floatFrom(-8)}
                className='flex h-8 items-center gap-1 rounded-lg bg-popover pr-1 pl-3 text-xs shadow-card-lg'
              >
                Choose an {source.output ? 'input' : 'output'}
                <TooltipIconButton label='Cancel' size='sm' extendHitArea={false} onClick={() => setSource(null)}>
                  <X aria-hidden='true' className='size-3.5' />
                </TooltipIconButton>
              </motion.div>
            ) : (running || run) && (
              <motion.div
                key='run'
                role='status'
                {...floatFrom(-8)}
                className='flex h-8 w-44 items-center rounded-lg bg-popover pr-1 text-xs shadow-card-lg'
              >
                <button
                  type='button'
                  className='flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg pl-3 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50'
                  onClick={() => show('run')}
                >
                  <RunIcon status={runStatus} />
                  <span className='truncate tabular-nums'>{runLabel}</span>
                </button>
                <TooltipIconButton
                  label={running ? 'Stop run' : 'Clear run'}
                  size='sm'
                  extendHitArea={false}
                  disabled={running && (!runId || stopping === runId)}
                  onClick={() => {
                    if (running) {
                      void stop(runId);
                      return;
                    }
                    setRunId(null);
                    setRun(null);
                    setResults(undefined);
                    if (sheet === 'run') closeSheet();
                  }}
                >
                  <Swap id={running ? 'stop' : 'clear'}>
                    {running ? (
                      <Square aria-hidden='true' className='size-3 fill-current' />
                    ) : (
                      <X aria-hidden='true' className='size-3.5' />
                    )}
                  </Swap>
                </TooltipIconButton>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <AnimatePresence>{card || null}</AnimatePresence>
        <Notice message={error} onClose={() => setError('')} />
        <p role='status' aria-label='Graph status' className='sr-only'>
          {graph.nodes.length} nodes, {graph.edges.length} edges, {selection.size} selected
        </p>
      </div>
    </div>
  );
}
