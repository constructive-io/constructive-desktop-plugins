import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Box, Building2, ClipboardList, Ruler } from 'lucide-react';
import { WebGLRenderer } from 'three';
import type {
  PaneDefinition,
  PaneProps,
} from '@constructive-desktop/plugin-workspace/kit';
import {
  Constructive3DPlayer,
  Constructive3DViewControls,
  type ViewState,
} from '@constructive-3d/threejs';
import { nodeAt } from '@constructive-desktop/plugin-workspace/kit';
import { buildingOf, report } from './commands.ts';
import {
  type Building,
  buildingProps,
  footprint,
  openings,
  PLANS,
  ROOFS,
  roofOf,
  summary,
} from './model.ts';
import { compileBuilding } from './scene.ts';

const button =
  'rounded border border-border px-2 py-1 text-xs capitalize hover:bg-muted disabled:opacity-40';
const pressed = 'bg-accent text-accent-foreground';
const PLAN_NAMES: Record<(typeof PLANS)[number], string> = {
  rectangle: 'Block',
  l: 'L',
  u: 'U',
  t: 'T',
  lsystem: 'Grown',
};
const LABELS: Record<string, string> = {
  floors: 'Floors',
  floorHeight: 'Floor height (m)',
  width: 'Width (m)',
  depth: 'Depth (m)',
  seed: 'Seed',
  growth: 'Growth',
  windowWidth: 'Window width (m)',
  windowHeight: 'Window height (m)',
  bay: 'Window spacing (m)',
};

function useBuilding(store: PaneProps['store']) {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  // The same building object while the building node is unchanged, so a move
  // of focus or a resize does not rebuild the scene.
  // A pane opened before the first edit has no building folder to hash yet.
  const hash = nodeAt(state.graph, '/building') ? store.hash('/building') : '';
  const held = useRef<{ hash: string; building: Building }>(null);
  if (held.current?.hash !== hash)
    held.current = { hash, building: buildingOf(state) };
  return held.current.building;
}

function FormPane({ store }: PaneProps) {
  const b = useBuilding(store);
  const [error, setError] = useState('');
  const set = (name: string, value: string | number) => {
    const result = store.dispatch({
      name: 'building.set',
      args: { [name]: value },
    });
    setError(result.ok === false ? result.error.message : '');
  };
  const slider = (name: keyof Building) => {
    const def = buildingProps.find((d) => d.name === name);
    const { minimum, maximum } = (def as { schema: Record<string, number> })
      .schema;
    return (
      <label key={name} className="block">
        <span className="flex justify-between">
          {LABELS[name]} <span className="font-mono">{b[name]}</span>
        </span>
        <input
          aria-label={LABELS[name]}
          className="block w-full"
          type="range"
          min={minimum}
          max={maximum}
          step={def.type === 'integer' ? 1 : 0.1}
          value={b[name]}
          onChange={(e) => set(name, Number(e.target.value))}
        />
      </label>
    );
  };
  const section =
    'mt-2 text-[11px] uppercase tracking-wide text-muted-foreground';
  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-auto p-4 text-xs">
      <div>
        <h2 className="text-sm font-medium">Building</h2>
        <p className="mt-1 text-muted-foreground">
          Every change is one undo step and updates the plan, model and
          schedule.
        </p>
      </div>
      <h3 className={section}>Plan</h3>
      <div className="flex flex-wrap gap-1">
        {PLANS.map((plan) => (
          <button
            key={plan}
            type="button"
            className={`${button} ${b.plan === plan ? pressed : ''}`}
            aria-pressed={b.plan === plan}
            onClick={() => set('plan', plan)}
          >
            {PLAN_NAMES[plan]}
          </button>
        ))}
      </div>
      {b.plan === 'lsystem' && (
        <>
          <p className="text-muted-foreground">
            Grown from a seed by an L-system: each seed is a different plan.
          </p>
          {slider('growth')}
          <div className="flex items-center gap-2">
            <button
              type="button"
              className={button}
              onClick={() => set('seed', (b.seed + 1) % 10000)}
            >
              Grow another
            </button>
            <span className="font-mono">seed {b.seed}</span>
          </div>
        </>
      )}
      {(['width', 'depth'] as const).map(slider)}
      <h3 className={section}>Floors</h3>
      {(['floors', 'floorHeight'] as const).map(slider)}
      <h3 className={section}>Windows</h3>
      {(['bay', 'windowWidth', 'windowHeight'] as const).map(slider)}
      <h3 className={section}>Roof</h3>
      <div className="flex flex-wrap gap-1">
        {ROOFS.map((roof) => (
          <button
            key={roof}
            type="button"
            className={`${button} ${roofOf(b) === roof ? pressed : ''}`}
            aria-pressed={roofOf(b) === roof}
            disabled={roof !== 'flat' && b.plan !== 'rectangle'}
            onClick={() => set('roof', roof)}
          >
            {roof}
          </button>
        ))}
      </div>
      {b.plan !== 'rectangle' && (
        <p className="text-muted-foreground">
          Pitched roofs fit the block plan; other plans have a flat roof.
        </p>
      )}
      <div className="mt-2 flex gap-2">
        <button
          className={button}
          onClick={() => store.dispatch({ name: 'undo' })}
          disabled={!store.canUndo()}
        >
          Undo
        </button>
        <button
          className={button}
          onClick={() => store.dispatch({ name: 'redo' })}
          disabled={!store.canRedo()}
        >
          Redo
        </button>
        <button
          className={button}
          onClick={() => store.dispatch({ name: 'building.reset' })}
        >
          Reset
        </button>
      </div>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

function PlanPane({ store }: PaneProps) {
  const b = useBuilding(store);
  const points = footprint(b);
  const s = summary(b);
  const pad = Math.max(b.width, b.depth) * 0.12;
  const mark = b.windowWidth / 2;
  return (
    <div className="flex h-full min-h-0 flex-col p-4 text-xs">
      <h2 className="text-sm font-medium">Floor plan</h2>
      <p className="mt-1 text-muted-foreground">
        {b.width} × {b.depth} m · {s.floorArea.toFixed(1)} m² per floor ·{' '}
        {s.perimeter.toFixed(1)} m of wall
      </p>
      <svg
        role="img"
        aria-label="Floor plan"
        className="mt-3 min-h-0 w-full flex-1 text-foreground"
        viewBox={`${-b.width / 2 - pad} ${-b.depth / 2 - pad} ${b.width + pad * 2} ${b.depth + pad * 2}`}
      >
        <polygon
          points={points.map((p) => p.join(',')).join(' ')}
          fill="currentColor"
          fillOpacity="0.06"
          stroke="currentColor"
          strokeWidth="0.3"
          strokeLinejoin="miter"
        />
        {openings(b).map(({ at, along }, n) => (
          <line
            key={n}
            x1={at[0] - along[0] * mark}
            y1={at[1] - along[1] * mark}
            x2={at[0] + along[0] * mark}
            y2={at[1] + along[1] * mark}
            stroke="#38bdf8"
            strokeWidth="0.45"
          />
        ))}
      </svg>
      <p className="mt-2 text-muted-foreground">
        Walls in outline, windows in blue. Every floor shares this plan.
      </p>
    </div>
  );
}

function SchedulePane({ store }: PaneProps) {
  const b = useBuilding(store);
  const s = summary(b);
  const facts = [
    ['Height', `${s.height.toFixed(1)} m`],
    ['Gross area', `${s.grossArea.toFixed(0)} m²`],
    ['Glazing', `${Math.round(s.glazing * 100)}%`],
  ];
  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-auto p-4 text-xs">
      <h2 className="text-sm font-medium">Schedule</h2>
      <div className="grid grid-cols-3 gap-2">
        {facts.map(([label, value]) => (
          <div key={label} className="rounded border border-border p-2">
            <div className="text-muted-foreground">{label}</div>
            <div className="mt-1 font-mono text-sm">{value}</div>
          </div>
        ))}
      </div>
      <table className="w-full text-left">
        <thead className="text-muted-foreground">
          <tr>
            <th className="py-1 font-normal">Element</th>
            <th className="py-1 font-normal">BIM class</th>
            <th className="py-1 text-right font-normal">Count</th>
            <th className="py-1 text-right font-normal">Quantity</th>
          </tr>
        </thead>
        <tbody>
          {s.lines.map((line) => (
            <tr key={line.ifc} className="border-t border-border">
              <td className="py-1.5 capitalize">{line.element}</td>
              <td className="py-1.5 font-mono text-muted-foreground">
                {line.ifc}
              </td>
              <td className="py-1.5 text-right font-mono">{line.count}</td>
              <td className="py-1.5 text-right font-mono">
                {line.quantity.toFixed(1)} {line.unit}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ModelPane({ store }: PaneProps) {
  const b = useBuilding(store);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState('');
  const savedView = useRef<ViewState>(null);
  const renderer = useRef<WebGLRenderer>(null);
  useEffect(
    () => () => {
      renderer.current?.dispose();
      renderer.current = null;
    },
    []
  );
  useEffect(() => {
    const compiled = compileBuilding(b);
    if ('diagnostics' in compiled) {
      setError(compiled.diagnostics.map((d) => d.message).join('\n'));
      return;
    }
    let player: Constructive3DPlayer,
      controls: Constructive3DViewControls,
      observer: ResizeObserver;
    try {
      // One WebGL context for the life of the pane; only the scene changes.
      renderer.current ??= new WebGLRenderer({
        canvas: canvas.current,
        antialias: true,
      });
      player = new Constructive3DPlayer(compiled.value, {
        canvas: canvas.current,
        renderer: renderer.current,
      });
      controls = new Constructive3DViewControls(player, canvas.current, {
        fly: false,
      });
      const resize = () => {
        const element = canvas.current;
        if (!element) return;
        const r = element.getBoundingClientRect();
        renderer.current.setSize(
          Math.max(1, Math.round(r.width * devicePixelRatio)),
          Math.max(1, Math.round(r.height * devicePixelRatio)),
          false
        );
        const frame = player.renderFrame(0);
        if ('diagnostics' in frame)
          throw new Error(frame.diagnostics.map((d) => d.message).join('\n'));
      };
      observer = new ResizeObserver(resize);
      observer.observe(canvas.current);
      resize();
      // Cameras exist only after the first frame, so the view is set after it.
      if (savedView.current) controls.setView(savedView.current);
      setError('');
    } catch (e) {
      observer?.disconnect();
      controls?.dispose();
      player?.dispose();
      setError((e as Error).message);
    }
    return () => {
      observer?.disconnect();
      if (controls) {
        savedView.current = controls.getView();
        controls.dispose();
      }
      player?.dispose();
    };
  }, [b]);
  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <div className="p-3 text-xs text-muted-foreground">
        3D model · drag to orbit · scroll to zoom · F to frame
      </div>
      <canvas
        ref={canvas}
        aria-label="3D model of the building"
        className="min-h-0 w-full flex-1"
      />
      {error && (
        <div
          role="alert"
          className="absolute inset-8 rounded bg-background p-4 text-xs text-destructive"
        >
          {error}
        </div>
      )}
    </div>
  );
}

const text = ({ store }: PaneProps) => report(buildingOf(store.getSnapshot()));
export const buildingPanes: Record<string, PaneDefinition> = {
  'building.form': {
    title: 'Building',
    icon: Building2,
    Visual: FormPane,
    text,
  },
  'building.plan': { title: 'Floor plan', icon: Ruler, Visual: PlanPane, text },
  'building.model': { title: '3D model', icon: Box, Visual: ModelPane },
  'building.schedule': {
    title: 'Schedule',
    icon: ClipboardList,
    Visual: SchedulePane,
    text,
  },
};
