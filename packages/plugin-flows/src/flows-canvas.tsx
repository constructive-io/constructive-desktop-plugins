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
import type { EdgeEndpoint, Graph } from '@fbp/types';
import { type PointerEvent, useRef, useState } from 'react';

import type { FunctionDefinition, Step } from './flows-api';
import { deriveInterface } from './canvas-model';
import { NODE_MIME } from './node-palette';
import {
  NODE_WIDTH,
  PORT_ROW,
  PORT_Y,
  authoredName,
  edgeKey,
  ports,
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
  onSelect: (nodes: Set<string>) => void;
  onSelectEdge: (key: string) => void;
  onMove: (nodes: Set<string>, dx: number, dy: number) => void;
  onAdd: (type: string, at: { x: number; y: number }) => void;
  onConnect: (output: EdgeEndpoint, input: EdgeEndpoint) => void;
  onPort: (port: EdgeEndpoint, isOutput: boolean) => void;
};

const PORT_COLORS: Record<string, string> = {
  string: 'text-green-500',
  number: 'text-blue-500',
  boolean: 'text-amber-500',
  json: 'text-violet-500',
  object: 'text-violet-500',
  element: 'text-pink-500',
};

const STATE_COLORS: Record<string, string> = {
  running: 'text-primary',
  queued: 'text-primary',
  waiting: 'text-primary',
  completed: 'text-foreground',
  failed: 'text-destructive',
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
    const fn = functions.get(node.type);
    const compound =
      node.nodes &&
      deriveInterface({ ...node, nodes: node.nodes, edges: node.edges ?? [] });
    const boundaryType = node.props?.find(
      ({ name }) => name === 'valueType',
    )?.value;
    const typed = (entries: ReturnType<typeof ports>) =>
      ['graphInput', 'graphOutput', 'graphProp'].includes(node.type) &&
      typeof boundaryType === 'string'
        ? entries.map((entry) =>
            entry.name === 'value' ? { ...entry, type: boundaryType } : entry,
          )
        : entries;
    const inputs = typed(ports(graph, compound || node, 'inputs', fn?.inputs));
    const outputs = typed(
      ports(graph, compound || node, 'outputs', fn?.outputs),
    );
    return {
      node,
      x,
      y,
      inputs,
      outputs,
      height: PORT_Y + PORT_ROW * Math.max(1, inputs.length, outputs.length),
    };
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
    inset: { side: 20, top: 26, bottom: 64 },
  });

  const layout = nodes.map((item) =>
    moving?.names.has(item.node.name)
      ? { ...item, x: item.x + moving.dx, y: item.y + moving.dy }
      : item,
  );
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
      className='min-h-56 min-w-0 flex-1'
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
        className='min-h-56 min-w-0 flex-1'
        onPaneClick={() => {
          if (!skipPane.current) onSelect(new Set());
        }}
        overlay={<CanvasZoomControls viewport={viewport} fit />}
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
            const boundary = ['graphInput', 'graphProp'].includes(byName.get(edge.src.node)?.node.type ?? '');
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
                      state === 'failed' ? 'stroke-destructive'
                        : state === 'running' ? 'stroke-amber-500'
                        : state === 'delivered' ? 'stroke-green-500' : 'stroke-muted-foreground',
                    )}
                    strokeWidth={3}
                  >
                    <title>{state}{src?.durationMs != null ? ` · source: ${src.durationMs} ms` : ''}</title>
                  </path>
                )}
                {animateFlow && state === 'running' && (
                  <path
                    aria-hidden='true'
                    d={wirePath(start, end)}
                    fill='none'
                    strokeWidth={3}
                    strokeDasharray='8 8'
                    className='stroke-amber-100 motion-reduce:hidden'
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
                  strokeWidth={selectedEdge === key ? 5 : 16}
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
            className='pointer-events-none absolute z-10 border border-primary bg-primary/15'
            style={box}
          />
        )}
        {layout.map(({ node, x, y, inputs, outputs }) => {
          const step = steps?.get(node.name);
          const state = step?.status;
          return (
            <div
              key={node.name}
              className='absolute'
              style={{ left: x, top: y, width: NODE_WIDTH }}
            >
              <NodeShell
                data-canvas-node
                data-output-target={node.name === outputTarget || undefined}
                data-node-execution={state}
                selected={selected.has(node.name)}
                tone={state === 'running' || node.name === outputTarget ? 'target' : 'plain'}
              >
                <button
                  type='button'
                  className='block h-10 w-full cursor-move truncate px-2 text-left text-sm font-medium'
                  aria-pressed={selected.has(node.name)}
                  title={node.type}
                  onClick={(event) => {
                    if (event.detail === 0) onSelect(new Set([node.name]));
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
                    if (next && (next.dx || next.dy))
                      onMove(next.names, next.dx, next.dy);
                  }}
                  onLostPointerCapture={() => {
                    drag.current = null;
                    setMoving(null);
                  }}
                >
                  {authoredName(node)}{' '}
                  {state && (
                    <span
                      className={cn(
                        'ml-1 text-xs',
                        STATE_COLORS[state] ?? 'text-muted-foreground',
                      )}
                    >
                      · {state}{step?.durationMs != null ? ` · ${step.durationMs} ms` : ''}
                    </span>
                  )}
                </button>
                <div className='grid grid-cols-2 gap-2 px-1 pb-2'>
                  {(['inputs', 'outputs'] as const).map((direction) => (
                    <div
                      key={direction}
                      className={cn(
                        'min-w-0',
                        direction === 'outputs' && 'text-right',
                      )}
                    >
                      {(direction === 'inputs' ? inputs : outputs).map(
                        (port) => {
                          const end = { node: node.name, port: port.name };
                          const output = direction === 'outputs';
                          const active =
                            connecting?.output === output &&
                            samePort(connecting.end, end);
                          const type = port.type
                            ?.toLowerCase()
                            .replace(/\[\]$/, '');
                          const dot = (
                            <span
                              className={
                                PORT_COLORS[type] ?? 'text-muted-foreground'
                              }
                              aria-hidden='true'
                            >
                              {port.optional ? '○' : '●'}
                            </span>
                          );
                          return (
                            <button
                              key={port.name}
                              type='button'
                              className={cn(
                                'block w-full truncate rounded px-1 text-xs hover:bg-accent',
                                output ? 'text-right' : 'text-left',
                                active && 'bg-accent',
                              )}
                              style={{ height: PORT_ROW }}
                              aria-label={`${node.name} ${output ? 'output' : 'input'} ${port.name}`}
                              aria-pressed={active}
                              title={`${port.name}: ${port.type ?? 'any'}${port.optional ? ' (optional)' : ''}`}
                              data-flow-port={port.name}
                              data-node={node.name}
                              data-output={output}
                              onPointerDown={(event) => {
                                if (event.button !== 0) return;
                                wireStart.current = {
                                  end,
                                  output,
                                  x: event.clientX,
                                  y: event.clientY,
                                };
                                setPointer(
                                  coordinate(event.clientX, event.clientY),
                                );
                                event.currentTarget.setPointerCapture(
                                  event.pointerId,
                                );
                              }}
                              onClick={() => {
                                if (!skipPane.current) onPort(end, output);
                              }}
                            >
                              {output ? (
                                <>
                                  {port.name} {dot}
                                </>
                              ) : (
                                <>
                                  {dot} {port.name}
                                </>
                              )}
                            </button>
                          );
                        },
                      )}
                    </div>
                  ))}
                </div>
              </NodeShell>
            </div>
          );
        })}
      </CanvasSurface>
    </div>
  );
}
