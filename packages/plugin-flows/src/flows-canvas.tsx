import { cn } from '@constructive-io/ui';
import {
  CanvasSurface,
  CanvasWire,
  CanvasZoomControls,
  NodeShell,
  useCanvasViewport,
  wirePath,
  type WirePoint,
} from '@constructive-io/ui/workspace-kit';
import { GRAPH_INPUT, GRAPH_PROP } from '@fbp/spec';
import type { PortRef as EdgeEndpoint, Graph } from '@fbp/spec';
import { type PointerEvent, type ReactNode, useEffect, useEffectEvent, useRef, useState } from 'react';

import type { FunctionDefinition, Step } from './flows-api';
import { nodeHeight, nodePorts } from './canvas-model';
import { NODE_MIME } from './node-palette';
import { duration, RunIcon } from './run-details';
import {
  NODE_WIDTH,
  PORT_ROW,
  PORT_Y,
  authoredName,
  edgeKey,
  position,
  samePort,
} from './graph-model';

type CanvasProps = {
  graph: Graph;
  functions: Map<string, FunctionDefinition>;
  selected: Set<string>;
  selectedEdge: string | null;
  source: { end: EdgeEndpoint; output: boolean } | null;
  steps?: Map<string, Step>;
  animateFlow: boolean;
  outputTarget?: string;
  /** A node to bring into view, and the card that must not cover it. */
  shown?: { node: string; card: DOMRect };
  /** Controls that share the floating bar with the zoom buttons. */
  toolbar: ReactNode;
  onOpen: (name: string, element: HTMLElement) => void;
  onSelect: (nodes: Set<string>) => void;
  onSelectEdge: (key: string) => void;
  onMove: (nodes: Set<string>, dx: number, dy: number) => void;
  onAdd: (type: string, at: { x: number; y: number }) => void;
  onConnect: (output: EdgeEndpoint, input: EdgeEndpoint) => void;
  onPort: (port: EdgeEndpoint, isOutput: boolean) => void;
};

const PORT_COLORS: Record<string, string> = {
  string: 'text-chart-5',
  number: 'text-chart-1',
  boolean: 'text-chart-4',
  json: 'text-chart-3',
  object: 'text-chart-3',
  element: 'text-chart-2',
};

export function FlowsCanvas({
  graph,
  functions,
  selected,
  selectedEdge,
  source,
  steps,
  animateFlow,
  outputTarget,
  shown,
  toolbar,
  onOpen,
  onSelect,
  onSelectEdge,
  onMove,
  onAdd,
  onConnect,
  onPort,
}: CanvasProps) {
  const [moving, setMoving] = useState<{
    names: Set<string>;
    dx: number;
    dy: number;
  } | null>(null);
  const drag = useRef<{
    names: Set<string>;
    clientX: number;
    clientY: number;
  } | null>(null);
  const layer = useRef<HTMLDivElement>(null);
  const [pointer, setPointer] = useState<WirePoint>(null);
  const [wire, setWire] = useState<CanvasProps['source']>(null);
  const wireStart = useRef<{
    end: EdgeEndpoint;
    output: boolean;
    x: number;
    y: number;
  }>(null);
  const boxStart = useRef<WirePoint>(null);
  const [box, setBox] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
  }>(null);
  const skipPane = useRef(false);
  const nodes = graph.nodes.map((node, index) => {
    const { x, y } = position(node, index);
    const ports = nodePorts(graph, node, functions.get(node.type));
    return { node, x, y, ...ports, height: nodeHeight(ports) };
  });
  const xMin = Math.min(0, ...nodes.map(({ x }) => x));
  const yMin = Math.min(0, ...nodes.map(({ y }) => y));
  const size = {
    width: Math.max(NODE_WIDTH, ...nodes.map(({ x }) => x + NODE_WIDTH)) - xMin,
    height: Math.max(100, ...nodes.map(({ y, height }) => y + height)) - yMin,
  };
  const viewport = useCanvasViewport(size.width, {
    fit: 'contain',
    contentHeight: size.height,
    contentOrigin: { x: xMin, y: yMin },
    minZoom: 0.2,
    minFitZoom: 0.34,
    inset: { side: 20, top: 52, bottom: 64 },
  });

  const layout = nodes.map((item) =>
    moving?.names.has(item.node.name)
      ? { ...item, x: item.x + moving.dx, y: item.y + moving.dy }
      : item,
  );
  const known = useRef(new Set(graph.nodes.map(({ name }) => name)));
  const showAdded = useEffectEvent(() => {
    const added = layout.filter(({ node }) => selected.has(node.name) && !known.current.has(node.name));
    known.current = new Set(graph.nodes.map(({ name }) => name));
    if (!added.length) return;
    const x = Math.min(...added.map((item) => item.x));
    const y = Math.min(...added.map((item) => item.y));
    const box = {
      x,
      y,
      width: Math.max(...added.map((item) => item.x)) + NODE_WIDTH - x,
      height: Math.max(...added.map((item) => item.y + item.height)) - y,
    };
    // The view fits the new content first. `reveal` has to start from there.
    requestAnimationFrame(() => viewport.reveal(box));
  });
  useEffect(() => showAdded(), [graph.nodes]);

  const showNode = useEffectEvent(() => {
    const item = layout.find(({ node }) => node.name === shown?.node);
    const frame = viewport.viewportRef.current?.getBoundingClientRect();
    if (!item || !frame) return;
    const { zoom } = viewport.view;
    const { card } = shown;
    const box = { x: item.x, y: item.y, width: NODE_WIDTH, height: item.height };
    // Room for the card counts as part of the node, so the node ends up beside it.
    if (card.width < frame.width * 0.6) {
      const room = card.width / zoom;
      if (card.left - frame.left < frame.right - card.right) box.x -= room;
      box.width += room;
    } else {
      const room = card.height / zoom;
      if (card.top - frame.top < frame.bottom - card.bottom) box.y -= room;
      box.height += room;
    }
    viewport.reveal(box);
  });
  useEffect(() => showNode(), [shown]);

  const byName = new Map(layout.map((item) => [item.node.name, item]));
  function point(end: EdgeEndpoint, output: boolean): WirePoint | null {
    const item = byName.get(end.node);
    if (!item) return null;
    const index = (output ? item.outputs : item.inputs).findIndex(
      (port) => port.name === end.port,
    );
    if (index < 0) return null;
    return [
      item.x + (output ? NODE_WIDTH : 0),
      item.y + PORT_Y + index * PORT_ROW,
    ];
  }

  function dragPoint(event: PointerEvent) {
    const start = drag.current;
    if (!start) return null;
    return {
      names: start.names,
      dx: Math.round((event.clientX - start.clientX) / viewport.view.zoom),
      dy: Math.round((event.clientY - start.clientY) / viewport.view.zoom),
    };
  }

  function coordinate(clientX: number, clientY: number): WirePoint {
    const rect = layer.current?.getBoundingClientRect();
    return [
      Math.round((clientX - (rect?.left ?? 0)) / viewport.view.zoom),
      Math.round((clientY - (rect?.top ?? 0)) / viewport.view.zoom),
    ];
  }

  const connecting = wire ?? source;
  const anchor = connecting && point(connecting.end, connecting.output);

  return (
    <div
      data-flow-canvas
      className='absolute inset-0'
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes(NODE_MIME))
          event.preventDefault();
      }}
      onDrop={(event) => {
        const type = event.dataTransfer.getData(NODE_MIME);
        if (!type) return;
        event.preventDefault();
        viewport.hold();
        const [x, y] = coordinate(event.clientX, event.clientY);
        onAdd(type, { x, y });
      }}
      onKeyDownCapture={(event) => {
        if (event.key === 'Escape' && wireStart.current) {
          skipPane.current = true;
          wireStart.current = null;
          setWire(null);
        }
      }}
      onPointerDownCapture={(event) => {
        skipPane.current = false;
        if (
          !event.shiftKey ||
          event.button !== 0 ||
          (event.target as Element).closest(
            'button,[data-canvas-node],[data-flow-edge]',
          )
        )
          return;
        const canvas =
          event.currentTarget.querySelector<HTMLElement>('[role=region]');
        canvas?.focus();
        viewport.hold();
        event.stopPropagation();
        event.currentTarget.setPointerCapture(event.pointerId);
        boxStart.current = coordinate(event.clientX, event.clientY);
      }}
      onPointerMove={(event) => {
        const [x, y] = coordinate(event.clientX, event.clientY);
        if (source || wireStart.current) setPointer([x, y]);
        const start = wireStart.current;
        if (
          start &&
          Math.hypot(start.x - event.clientX, start.y - event.clientY) > 4
        )
          setWire(start);
        const corner = boxStart.current;
        if (corner)
          setBox({
            left: Math.min(x, corner[0]),
            top: Math.min(y, corner[1]),
            width: Math.abs(x - corner[0]),
            height: Math.abs(y - corner[1]),
          });
      }}
      onPointerUp={(event) => {
        if (boxStart.current) {
          boxStart.current = null;
          skipPane.current = true;
          if (box)
            onSelect(
              new Set(
                layout
                  .filter(
                    ({ x, y, height }) =>
                      x < box.left + box.width &&
                      x + NODE_WIDTH > box.left &&
                      y < box.top + box.height &&
                      y + height > box.top,
                  )
                  .map(({ node }) => node.name),
              ),
            );
          setBox(null);
        }
        const start = wireStart.current;
        wireStart.current = null;
        setWire(null);
        if (
          !start ||
          Math.hypot(start.x - event.clientX, start.y - event.clientY) <= 4
        )
          return;
        skipPane.current = true;
        const finish = document
          .elementFromPoint(event.clientX, event.clientY)
          ?.closest<HTMLElement>('[data-flow-port]');
        if (!finish) return;
        const end = {
          node: finish.dataset.node,
          port: finish.dataset.flowPort,
        };
        const output = finish.dataset.output === 'true';
        if (output !== start.output)
          onConnect(output ? end : start.end, output ? start.end : end);
      }}
      onPointerCancel={() => {
        boxStart.current = null;
        wireStart.current = null;
        setBox(null);
        setWire(null);
      }}
    >
      <CanvasSurface
        viewport={viewport}
        layerRef={layer}
        label='Flow canvas. Drag empty space to pan or use the zoom controls.'
        className='rounded-none bg-transparent p-0 shadow-none!'
        onPaneClick={() => {
          if (!skipPane.current) onSelect(new Set());
        }}
        overlay={
          <div
            data-no-pan
            className='absolute bottom-2 left-1/2 z-10 flex -translate-x-1/2 cursor-default items-center gap-0.5 rounded-xl bg-popover p-1 shadow-card-lg'
          >
            {toolbar}
            <span aria-hidden='true' className='mx-0.5 h-4 w-px bg-border' />
            <CanvasZoomControls
              viewport={viewport}
              fit
              className='static translate-x-0 bg-transparent p-0 shadow-none!'
            />
          </div>
        }
      >
        <svg className='pointer-events-none absolute size-px overflow-visible'>
          {graph.edges.map((edge) => {
            const start = point(edge.src, true);
            const end = point(edge.dst, false);
            if (!start || !end) return null;
            const key = edgeKey(edge);
            const label = `${edge.src.node}.${edge.src.port} → ${edge.dst.node}.${edge.dst.port}`;
            const src = steps?.get(edge.src.node);
            const dst = steps?.get(edge.dst.node);
            const boundary = [GRAPH_INPUT, GRAPH_PROP].includes(byName.get(edge.src.node)?.node.type ?? '');
            const state = src?.status === 'failed' || dst?.status === 'failed' ? 'failed'
              : src?.status === 'running' ? 'running'
              : src?.status === 'completed' || (boundary && dst) ? 'delivered'
              : src || dst ? 'pending' : undefined;
            return (
              <g key={key}>
                <CanvasWire start={start} end={end} />
                {state && (
                  <path
                    data-edge-execution={state}
                    d={wirePath(start, end)}
                    fill='none'
                    className={cn(
                      'transition-[stroke] duration-250 motion-reduce:transition-none',
                      state === 'failed' ? 'stroke-destructive'
                        : state === 'running' ? 'stroke-primary'
                        : state === 'delivered' ? 'stroke-success' : 'stroke-border',
                    )}
                    strokeWidth={2}
                  >
                    <title>{state}{src?.durationMs != null ? ` · source: ${src.durationMs} ms` : ''}</title>
                  </path>
                )}
                {animateFlow && state === 'running' && (
                  <path
                    aria-hidden='true'
                    d={wirePath(start, end)}
                    fill='none'
                    strokeWidth={2}
                    strokeDasharray='8 8'
                    className='stroke-background motion-reduce:hidden'
                  >
                    <animate attributeName='stroke-dashoffset' from='16' to='0' dur='0.55s' repeatCount='indefinite' />
                  </path>
                )}
                <path
                  data-flow-edge
                  role='button'
                  aria-label={`Select edge ${label}`}
                  aria-pressed={selectedEdge === key}
                  tabIndex={0}
                  d={wirePath(start, end)}
                  className={cn(
                    'pointer-events-auto cursor-pointer fill-none',
                    selectedEdge === key
                      ? 'stroke-primary'
                      : 'stroke-transparent',
                  )}
                  strokeWidth={selectedEdge === key ? 3 : 16}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.stopPropagation();
                    event.currentTarget.focus();
                    onSelectEdge(key);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === ' ' || event.key === 'Enter') {
                      event.preventDefault();
                      event.stopPropagation();
                      onSelectEdge(key);
                    }
                  }}
                />
              </g>
            );
          })}
          {anchor && pointer && (
            <g data-live-wire>
              <CanvasWire
                tone='live'
                start={connecting.output ? anchor : pointer}
                end={connecting.output ? pointer : anchor}
              />
            </g>
          )}
        </svg>
        {box && (
          <div
            data-selection-box
            className='pointer-events-none absolute z-10 rounded-md border border-primary bg-primary/10'
            style={box}
          />
        )}
        {layout.map(({ node, x, y, inputs, outputs, height }) => {
          const step = steps?.get(node.name);
          const state = step?.status;
          return (
            <div
              key={node.name}
              data-flow-node
              className='absolute'
              style={{ left: x, top: y, width: NODE_WIDTH }}
            >
              <NodeShell
                data-canvas-node
                data-output-target={node.name === outputTarget || undefined}
                data-node-execution={state}
                selected={selected.has(node.name)}
                tone={state === 'running' || node.name === outputTarget ? 'target' : 'plain'}
                style={{ height }}
                cardClassName='flex-1'
              >
                <button
                  type='button'
                  className='flex h-10 w-full cursor-move items-center gap-2 px-3 text-left text-sm font-medium outline-none'
                  aria-pressed={selected.has(node.name)}
                  title={node.type}
                  onClick={(event) => {
                    if (event.detail !== 0) return;
                    onSelect(new Set([node.name]));
                    onOpen(node.name, event.currentTarget);
                  }}
                  onPointerDown={(event) => {
                    if (event.button !== 0) return;
                    viewport.hold();
                    const names = event.shiftKey
                      ? new Set(selected)
                      : selected.has(node.name)
                        ? selected
                        : new Set([node.name]);
                    if (event.shiftKey) {
                      if (names.has(node.name)) names.delete(node.name);
                      else names.add(node.name);
                    }
                    onSelect(names);
                    if (!names.has(node.name)) return;
                    drag.current = {
                      names,
                      clientX: event.clientX,
                      clientY: event.clientY,
                    };
                    event.currentTarget.setPointerCapture(event.pointerId);
                  }}
                  onPointerMove={(event) => {
                    if (event.currentTarget.hasPointerCapture(event.pointerId))
                      setMoving(dragPoint(event));
                  }}
                  onPointerUp={(event) => {
                    const next = dragPoint(event);
                    drag.current = null;
                    setMoving(null);
                    if (!next) return;
                    if (next.dx || next.dy) onMove(next.names, next.dx, next.dy);
                    else if (!event.shiftKey) {
                      onSelect(new Set([node.name]));
                      onOpen(node.name, event.currentTarget);
                    }
                  }}
                  onLostPointerCapture={() => {
                    drag.current = null;
                    setMoving(null);
                  }}
                >
                  <span className='min-w-0 flex-1 truncate'>{authoredName(node)}</span>
                  {state && (
                    <>
                      <span className='sr-only'>{state}</span>
                      <span title={[state, duration(step.durationMs)].filter(Boolean).join(', ')}>
                        <RunIcon status={state} />
                      </span>
                    </>
                  )}
                </button>
              </NodeShell>
              {(['inputs', 'outputs'] as const).flatMap((direction) => {
                const output = direction === 'outputs';
                return (output ? outputs : inputs).map((port, index) => {
                  const end = { node: node.name, port: port.name };
                  const active = connecting?.output === output && samePort(connecting.end, end);
                  const type = port.type?.toLowerCase().replace(/\[\]$/, '');
                  return (
                    <button
                      key={`${direction}:${port.name}`}
                      type='button'
                      className={cn(
                        'group/port absolute flex w-1/2 cursor-crosshair items-center px-3.5 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground',
                        output ? 'right-0 justify-end' : 'left-0',
                      )}
                      style={{ height: PORT_ROW, top: PORT_Y + (index - 0.5) * PORT_ROW }}
                      aria-label={`${node.name} ${output ? 'output' : 'input'} ${port.name}`}
                      aria-pressed={active}
                      title={`${port.name}: ${port.type ?? 'any'}${port.optional ? ' (optional)' : ''}`}
                      data-flow-port={port.name}
                      data-node={node.name}
                      data-output={output}
                      onPointerDown={(event) => {
                        if (event.button !== 0) return;
                        wireStart.current = { end, output, x: event.clientX, y: event.clientY };
                        setPointer(coordinate(event.clientX, event.clientY));
                        event.currentTarget.setPointerCapture(event.pointerId);
                      }}
                      onClick={() => {
                        if (!skipPane.current) onPort(end, output);
                      }}
                    >
                      <span
                        aria-hidden='true'
                        data-port-knob={port.optional ? 'optional' : 'required'}
                        className={cn(
                          'absolute top-1/2 size-2.5 -translate-y-1/2 rounded-full border-2 border-current bg-card ring-2 ring-background transition-transform duration-150 ease-out group-hover/port:scale-140 group-focus-visible/port:scale-140 motion-reduce:transition-none',
                          output ? '-right-[5px]' : '-left-[5px]',
                          PORT_COLORS[type] ?? 'text-muted-foreground',
                          !port.optional && 'bg-current',
                          active && 'scale-140',
                        )}
                      />
                      <span className='truncate'>{port.name}</span>
                    </button>
                  );
                });
              })}
            </div>
          );
        })}
      </CanvasSurface>
    </div>
  );
}
