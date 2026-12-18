import type { PaneProps } from '@constructive-desktop/plugin-workspace/kit';
import { Boxes, ChevronRight, LogIn, Play, Shapes, Trash2 } from 'lucide-react';
import { type PointerEvent, useRef, useState } from 'react';
import { Button } from '@constructive-io/ui/button';
import {
  EmptyState,
  SurfaceBody,
  surfaceInsetClass,
} from '@constructive-io/ui/workspace-kit';
import { Workflow } from 'lucide-react';

import { flowOf } from './commands.ts';
import { SUBNET } from '@constructive-desktop/plugin-workspace/kit';

import { addable, BOUNDARY, nameOf, refsIn, typeOf } from './nodes.ts';

const WIDTH = 140;
const HEAD = 32;
const ROW = 22;
const BUTTON =
  'inline-flex h-7 items-center justify-center rounded-md border border-border bg-card px-2 shadow-2xs transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40';

const inputY = (index: number) => HEAD + ROW * index + ROW / 2;

// The canvas draws the flow and changes nothing itself: a click, a drag and a
// wire each run one command, the same ones a terminal line runs.
export function Canvas({ store, pane }: PaneProps) {
  const { graph, root, selected, values, scope, types, source } = flowOf(
    store.getSnapshot()
  );
  const path = scope.split('/').filter(Boolean);
  const kinds = addable(types, scope);
  const picked = graph.nodes.find((n) => n.name === selected);
  const run = (line: string) =>
    store.runLine(line, { focus: pane.address, source: 'canvas' });
  // The output being wired from, until an input is clicked.
  const [wire, setWire] = useState<string | null>(null);
  const drag = useRef<{ name: string; dx: number; dy: number } | null>(null);
  const moved = useRef(false);
  const [dragged, setDragged] = useState<{
    name: string;
    x: number;
    y: number;
  } | null>(null);

  const place = (name: string) => {
    const node = graph.nodes.find((n) => n.name === name);
    return dragged?.name === name
      ? dragged
      : {
          x: Number(
            node?.meta?.x ??
              (source ? (graph.nodes.indexOf(node) % 4) * 190 + 25 : 0)
          ),
          y: Number(
            node?.meta?.y ??
              (source
                ? Math.floor(graph.nodes.indexOf(node) / 4) * 220 + 25
                : 0)
          ),
        };
  };

  function move(event: PointerEvent) {
    if (source) return;
    if (!drag.current) return;
    setDragged({
      name: drag.current.name,
      x: Math.max(0, Math.round(event.clientX - drag.current.dx)),
      y: Math.max(0, Math.round(event.clientY - drag.current.dy)),
    });
  }

  function drop() {
    // The node moves on screen while dragged; letting go stores the place.
    if (dragged) run(`move-node ${dragged.name} ${dragged.x} ${dragged.y}`);
    // The click that ends a drag is not a selection.
    moved.current = Boolean(dragged);
    drag.current = null;
    setDragged(null);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col text-xs">
      {source ? (
        <div className="flex items-center gap-3 border-b border-border p-2">
          <span>Scene graph · edit in Constructive3D</span>
          <button className={BUTTON} onClick={() => run('graph.open')}>
            Return to flow
          </button>
        </div>
      ) : (
        <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-dashed border-border bg-card px-3 py-2">
          <span className="mr-1 text-muted-foreground">Add node</span>
          {kinds.map(({ value: type, detail }) => (
            <button
              key={type}
              type="button"
              title={detail}
              className={BUTTON}
              onClick={() => run(`add-node ${type}`)}
            >
              {type}
            </button>
          ))}
          <span className="flex-1" />
          <button
            type="button"
            className={`${BUTTON} gap-1.5`}
            disabled={!picked || BOUNDARY.includes(picked.type)}
            title="Put the selected node in a subnet"
            onClick={() => run('subnet')}
          >
            <Boxes className="size-3" /> Subnet
          </button>
          <button
            type="button"
            className={`${BUTTON} gap-1.5`}
            disabled={picked?.type !== SUBNET}
            title="Make the selected subnet a type: it is kept once, and nodes of that type run it"
            onClick={() => run('define')}
          >
            <Shapes className="size-3" /> Make type
          </button>
          <button
            type="button"
            className={BUTTON}
            disabled={!selected}
            aria-label="Remove the selected node"
            onClick={() => run('remove-node')}
          >
            <Trash2 className="size-3" />
          </button>
          <button
            type="button"
            className={`${BUTTON} gap-1.5 border-primary/20 bg-primary/10 text-primary hover:bg-primary/15`}
            onClick={() => run('run')}
          >
            <Play className="size-3" /> Run
          </button>
        </div>
      )}
      {scope && (
        <nav
          aria-label="Subnet"
          className="flex shrink-0 items-center gap-1 border-b border-border bg-muted/40 px-3 py-1.5"
        >
          {['flow', ...path].map((name, depth) => (
            <span key={depth} className="flex items-center gap-1">
              {depth > 0 && (
                <ChevronRight className="size-3 text-muted-foreground" />
              )}
              {depth === path.length ? (
                <span className="font-medium">{name}</span>
              ) : (
                <button
                  type="button"
                  className="text-muted-foreground underline-offset-2 hover:underline"
                  onClick={() => {
                    // One command for each level gone back out of.
                    for (let n = depth; n < path.length; n++) run('surface');
                  }}
                >
                  {name}
                </button>
              )}
            </span>
          ))}
        </nav>
      )}
      {wire && (
        <p className="shrink-0 border-b border-border px-2 py-1 text-muted-foreground">
          Click an input to wire {wire} into it.{' '}
          <button
            type="button"
            className="underline"
            onClick={() => setWire(null)}
          >
            Cancel
          </button>
        </p>
      )}
      <div
        className="relative min-h-0 flex-1 overflow-auto bg-muted/20 [background-image:radial-gradient(var(--border)_1px,transparent_1px)] [background-size:16px_16px]"
        onPointerMove={move}
        onPointerUp={drop}
        onPointerLeave={drop}
        onClick={() => selected && run('select-node --none')}
      >
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute left-0 top-0 size-full overflow-visible text-muted-foreground"
        >
          {[...graph.edges, ...refsIn(graph, scope)].map((edge) => {
            const from = place(edge.src.node);
            const to = place(edge.dst.node);
            const target = graph.nodes.find((n) => n.name === edge.dst.node);
            const x1 = from.x + WIDTH;
            const y1 = from.y + HEAD / 2;
            // A parameter fed by another node has no input: its dashed line
            // ends at the head of the node.
            const input = target
              ? typeOf(
                  { ...target, context: target.context ?? root.context },
                  types
                ).inputs.indexOf(edge.dst.port)
              : -1;
            const y2 = to.y + (input < 0 ? HEAD / 2 : inputY(input));
            const bend = Math.max(30, (to.x - x1) / 2);
            return (
              <path
                key={`${edge.dst.node}.${edge.dst.port}`}
                d={`M ${x1} ${y1} C ${x1 + bend} ${y1}, ${to.x - bend} ${y2}, ${to.x} ${y2}`}
                fill="none"
                stroke="currentColor"
                strokeWidth={1.5}
                strokeDasharray={input < 0 ? '4 3' : undefined}
              />
            );
          })}
        </svg>
        {graph.nodes.map((node) => {
          const { x, y } = place(node.name);
          const type = typeOf(
            { ...node, context: node.context ?? root.context },
            types
          );
          const key = scope ? `${scope}/${node.name}` : node.name;
          return (
            <div
              key={node.name}
              data-node={node.name}
              className={`${surfaceInsetClass} absolute rounded-xl bg-card shadow-card ${
                node.name === selected ? 'ring-2 ring-primary/50' : ''
              }`}
              style={{ left: x, top: y, width: WIDTH }}
              onClick={(event) => event.stopPropagation()}
            >
              <SurfaceBody>
                <div
                  className="flex cursor-grab items-center gap-1 border-b border-dashed border-border bg-muted/40 px-2"
                  style={{ height: HEAD }}
                  onPointerDown={(event) => {
                    moved.current = false;
                    drag.current = {
                      name: node.name,
                      dx: event.clientX - x,
                      dy: event.clientY - y,
                    };
                  }}
                >
                  <button
                    type="button"
                    className="min-w-0 flex-1 truncate text-left font-medium"
                    title={node.name}
                    onKeyDown={(event) => {
                      // Enter goes into a subnet. A node of a type, like any
                      // other node, has nothing inside: Enter selects it.
                      if (
                        event.key !== 'Enter' ||
                        node.type !== SUBNET ||
                        event.ctrlKey ||
                        event.metaKey ||
                        event.altKey ||
                        event.shiftKey
                      )
                        return;
                      event.preventDefault();
                      run(`dive ${node.name}`);
                    }}
                    onClick={(event) => {
                      // A keyboard press has no pointer and always selects.
                      const ended = moved.current && event.detail > 0;
                      moved.current = false;
                      if (!ended) run(`select-node ${node.name}`);
                    }}
                  >
                    {node.name}
                  </button>
                  {node.type === SUBNET ? (
                    <button
                      type="button"
                      aria-label={`Open ${node.name}`}
                      title="Look inside this subnet"
                      className="inline-flex items-center gap-1 rounded px-1 text-primary hover:bg-primary/10"
                      onClick={() => run(`dive ${node.name}`)}
                    >
                      <LogIn className="size-3" /> open
                    </button>
                  ) : (
                    <span className="truncate text-muted-foreground">
                      {nameOf(node.type)}
                    </span>
                  )}
                  <button
                    type="button"
                    aria-label={`Wire from ${node.name}`}
                    disabled={!!source}
                    title="Wire this node into an input"
                    className={`-mr-3 size-3 shrink-0 rounded-full border border-border ${
                      wire === node.name ? 'bg-primary' : 'bg-background'
                    }`}
                    onClick={() =>
                      setWire(wire === node.name ? null : node.name)
                    }
                  />
                </div>
                {type.inputs.map((input) => (
                  <div
                    key={input}
                    className="flex items-center gap-1"
                    style={{ height: ROW }}
                  >
                    <button
                      type="button"
                      aria-label={`Input ${input} of ${node.name}`}
                      disabled={!!source}
                      className="-ml-1.5 size-3 shrink-0 rounded-full border border-border bg-background hover:bg-primary"
                      onClick={() => {
                        if (!wire) return;
                        run(`connect ${wire} ${node.name}.${input}`);
                        setWire(null);
                      }}
                    />
                    <span className="text-muted-foreground">{input}</span>
                  </div>
                ))}
                {values && key in values && (
                  <div className="truncate border-t border-dashed border-border bg-primary/5 px-2 py-1.5 font-mono text-[11px] text-primary">
                    {JSON.stringify(values[key])}
                  </div>
                )}
              </SurfaceBody>
            </div>
          );
        })}
        {graph.nodes.length === 0 && (
          <EmptyState
            icon={Workflow}
            title={source ? 'No nodes in this group' : 'Build your first flow'}
            description={
              source
                ? 'Use Constructive3D to edit this scene.'
                : 'Start with a number, then connect nodes to transform it.'
            }
            className="m-auto max-w-md pt-16"
            action={
              !source && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => run('add-node const:number')}
                >
                  Add a number
                </Button>
              )
            }
          />
        )}
      </div>
    </div>
  );
}
