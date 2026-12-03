import { cn } from '@constructive-io/ui';
import {
  CanvasSurface,
  CanvasWire,
  CanvasZoomControls,
  NodeShell,
  useCanvasViewport,
  type WirePoint,
} from '@constructive-io/ui/workspace-kit';
import type { EdgeEndpoint, Graph } from '@fbp/types';
import { type PointerEvent, useRef, useState } from 'react';

import type { FunctionDefinition } from './flows-api';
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
  selected: string | null;
  source: EdgeEndpoint | null;
  states?: Map<string, string>;
  onSelect: (node: string | null) => void;
  onMove: (name: string, x: number, y: number) => void;
  onPort: (port: EdgeEndpoint, isOutput: boolean) => void;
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
  source,
  states,
  onSelect,
  onMove,
  onPort,
}: CanvasProps) {
  const [moving, setMoving] = useState<{
    name: string;
    x: number;
    y: number;
  } | null>(null);
  const drag = useRef<{
    name: string;
    x: number;
    y: number;
    clientX: number;
    clientY: number;
  } | null>(null);
  const nodes = graph.nodes.map((node, index) => {
    const { x, y } = position(node, index);
    const fn = functions.get(node.type);
    const inputs = ports(graph, node, 'inputs', fn?.inputs);
    const outputs = ports(graph, node, 'outputs', fn?.outputs);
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
    moving?.name === item.node.name ? { ...item, x: moving.x, y: moving.y } : item,
  );
  const byName = new Map(layout.map((item) => [item.node.name, item]));
  function point(end: EdgeEndpoint, output: boolean): WirePoint | null {
    const item = byName.get(end.node);
    if (!item) return null;
    const index = (output ? item.outputs : item.inputs).findIndex((port) => port.name === end.port);
    if (index < 0) return null;
    return [item.x + (output ? NODE_WIDTH : 0), item.y + PORT_Y + index * PORT_ROW];
  }

  function dragPoint(event: PointerEvent) {
    const start = drag.current;
    if (!start) return null;
    return {
      name: start.name,
      x: Math.round(start.x + (event.clientX - start.clientX) / viewport.view.zoom),
      y: Math.round(start.y + (event.clientY - start.clientY) / viewport.view.zoom),
    };
  }

  return (
    <CanvasSurface
      viewport={viewport}
      label='Flow canvas. Drag empty space to pan or use the zoom controls.'
      className='min-h-56 min-w-0 flex-1'
      onPaneClick={() => onSelect(null)}
      overlay={<CanvasZoomControls viewport={viewport} fit />}
    >
      <svg className='pointer-events-none absolute size-px overflow-visible' aria-hidden='true'>
        {graph.edges.map((edge) => {
          const start = point(edge.src, true);
          const end = point(edge.dst, false);
          return start && end ? <CanvasWire key={edgeKey(edge)} start={start} end={end} /> : null;
        })}
      </svg>
      {layout.map(({ node, x, y, inputs, outputs }) => {
        const state = states?.get(node.name);
        return (
          <div key={node.name} className='absolute' style={{ left: x, top: y, width: NODE_WIDTH }}>
            <NodeShell
              data-canvas-node
              selected={selected === node.name}
              tone={state === 'running' ? 'target' : 'plain'}
            >
              <button
                type='button'
                className='block h-10 w-full cursor-move truncate px-2 text-left text-sm font-medium'
                aria-pressed={selected === node.name}
                title={node.type}
                onClick={() => onSelect(node.name)}
                onPointerDown={(event) => {
                  if (event.button !== 0) return;
                  viewport.hold();
                  onSelect(node.name);
                  drag.current = {
                    name: node.name,
                    x,
                    y,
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
                  if (next && (next.x !== x || next.y !== y || moving))
                    onMove(next.name, next.x, next.y);
                }}
                onLostPointerCapture={() => {
                  drag.current = null;
                  setMoving(null);
                }}
              >
                {authoredName(node)}{' '}
                {state && (
                  <span
                    className={cn('ml-1 text-xs', STATE_COLORS[state] ?? 'text-muted-foreground')}
                  >
                    · {state}
                  </span>
                )}
              </button>
              <div className='grid grid-cols-2 gap-2 px-1 pb-2'>
                {(['inputs', 'outputs'] as const).map((direction) => (
                  <div
                    key={direction}
                    className={cn('min-w-0', direction === 'outputs' && 'text-right')}
                  >
                    {(direction === 'inputs' ? inputs : outputs).map((port) => {
                      const end = { node: node.name, port: port.name };
                      const output = direction === 'outputs';
                      const active = !!source && output && samePort(source, end);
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
                          aria-pressed={output ? active : undefined}
                          title={port.type ? `${port.name}: ${port.type}` : port.name}
                          onClick={() => onPort(end, output)}
                        >
                          {output ? `${port.name} ○` : `○ ${port.name}`}
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
            </NodeShell>
          </div>
        );
      })}
    </CanvasSurface>
  );
}
