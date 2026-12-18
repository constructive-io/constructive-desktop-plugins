import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent,
} from 'react';
import { Mountain, Paintbrush, Palette } from 'lucide-react';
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
import { finishStroke, mapOf, previewOf } from './commands.ts';
import { BRUSHES, clamp, fit, type DepthMap, type Point } from './field.ts';
import { compileMap } from './scene.ts';

const button =
  'rounded border border-border px-2 py-1 text-xs hover:bg-muted disabled:opacity-40';
function useMap(store: PaneProps['store']) {
  return previewOf(useSyncExternalStore(store.subscribe, store.getSnapshot));
}
function draw(canvas: HTMLCanvasElement, map: DepthMap) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const image = ctx.createImageData(map.columns, map.rows);
  map.samples.forEach((sample, i) => {
    const gray = Math.round(sample * 255);
    image.data.set([gray, gray, gray, 255], i * 4);
  });
  ctx.putImageData(image, 0, 0);
}

function PaintPane({ store }: PaneProps) {
  const map = useMap(store);
  const canvas = useRef<HTMLCanvasElement>(null);
  const gesture = useRef<{ id: number; base: DepthMap; points: Point[] }>(null);
  const [hover, setHover] = useState<Point>(null);
  const [error, setError] = useState('');
  const raf = useRef<number>(null);
  useEffect(() => {
    draw(canvas.current, map);
  }, [map]);
  useEffect(
    () => () => {
      if (raf.current !== null) cancelAnimationFrame(raf.current);
      if (gesture.current) store.dispatch({ name: 'depth.preview' });
    },
    []
  );
  const point = (e: PointerEvent<HTMLCanvasElement>): Point => {
    const r = e.currentTarget.getBoundingClientRect();
    return [
      clamp((e.clientX - r.left) / r.width),
      clamp((e.clientY - r.top) / r.height),
    ];
  };
  const configure = (args: Record<string, string | number>) => {
    const result = store.dispatch({ name: 'depth.configure', args });
    setError(result.ok === false ? result.error.message : '');
  };
  const preview = () => {
    if (raf.current !== null) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = null;
      if (!gesture.current) return;
      try {
        if (mapOf(store.getSnapshot()) !== gesture.current.base) return;
        const result = store.dispatch({
          name: 'depth.preview',
          args: { points: [...gesture.current.points] },
        });
        if (result.ok === false) setError(result.error.message);
      } catch (e) {
        setError((e as Error).message);
      }
    });
  };
  const finish = (e: PointerEvent<HTMLCanvasElement>, cancel = false) => {
    const held = gesture.current;
    if (!held || held.id !== e.pointerId) return;
    gesture.current = null;
    if (raf.current !== null) cancelAnimationFrame(raf.current);
    raf.current = null;
    // Do not overwrite an external edit made while the pointer was held.
    const result = finishStroke(
      store,
      held.base,
      cancel ? null : [...held.points, point(e)]
    );
    setError(result?.ok === false ? result.error.message : '');
    draw(canvas.current, mapOf(store.getSnapshot()));
    if (e.currentTarget.hasPointerCapture(e.pointerId))
      e.currentTarget.releasePointerCapture(e.pointerId);
  };
  const index = hover
    ? Math.round(hover[1] * (map.rows - 1)) * map.columns +
      Math.round(hover[0] * (map.columns - 1))
    : 0;
  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-auto p-4 text-xs">
      <div>
        <h2 className="text-sm font-medium">Paint elevation</h2>
        <p className="mt-1 text-muted-foreground">
          Pick a depth in the picker pane, then paint. One stroke is one undo
          step.
        </p>
      </div>
      <div className="flex flex-wrap gap-1">
        {BRUSHES.map((brush) => (
          <button
            key={brush}
            type="button"
            className={`${button} ${map.brush === brush ? 'bg-accent text-accent-foreground' : ''}`}
            aria-pressed={map.brush === brush}
            onClick={() => configure({ brush })}
          >
            {brush}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label>
          Brush radius{' '}
          <input
            aria-label="Brush radius"
            className="block w-full"
            type="range"
            min="0.02"
            max="0.3"
            step="0.01"
            value={map.radius}
            onChange={(e) => configure({ radius: Number(e.target.value) })}
          />
        </label>
        <label>
          Strength{' '}
          <input
            aria-label="Strength"
            className="block w-full"
            type="range"
            min="0.01"
            max="1"
            step="0.01"
            value={map.strength}
            onChange={(e) => configure({ strength: Number(e.target.value) })}
          />
        </label>
      </div>
      <canvas
        ref={canvas}
        width={map.columns}
        height={map.rows}
        aria-label="Depth map painting surface"
        className="aspect-square w-full cursor-crosshair rounded border border-border"
        style={{ touchAction: 'none', imageRendering: 'pixelated' }}
        onPointerDown={(e) => {
          if (e.button !== 0 || gesture.current) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          gesture.current = {
            id: e.pointerId,
            base: mapOf(store.getSnapshot()),
            points: [point(e)],
          };
          preview();
        }}
        onPointerMove={(e) => {
          const p = point(e);
          setHover(p);
          if (gesture.current?.id !== e.pointerId) return;
          if (gesture.current.points.length < 4095)
            gesture.current.points.push(p);
          preview();
        }}
        onPointerUp={(e) => finish(e)}
        onPointerCancel={(e) => finish(e, true)}
        onLostPointerCapture={(e) => finish(e, true)}
      />
      <p className="font-mono">
        sample {map.samples[index].toFixed(3)} → elevation{' '}
        {fit(map.samples[index], map.low, map.high).toFixed(3)}
      </p>
      <p className="text-muted-foreground">
        {map.columns} × {map.rows} samples · X/Z −10…10 · Y {map.low}…{map.high}
      </p>
      <div className="flex gap-2">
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
          onClick={() => store.dispatch({ name: 'depth.clear' })}
        >
          Clear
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

function PickerPane({ store }: PaneProps) {
  const map = useMap(store);
  const [error, setError] = useState('');
  const configure = (args: Record<string, string | number>) => {
    const result = store.dispatch({ name: 'depth.configure', args });
    setError(result.ok === false ? result.error.message : '');
  };
  const gray = Math.round(map.value * 255)
    .toString(16)
    .padStart(2, '0');
  return (
    <div className="flex h-full flex-col gap-4 overflow-auto p-4 text-xs">
      <h2 className="text-sm font-medium">Elevation picker</h2>
      <p className="text-muted-foreground">
        Black is low. White is high. Color brightness becomes a numeric depth.
      </p>
      <label>
        Elevation color
        <input
          aria-label="Elevation color"
          type="color"
          className="mt-2 h-20 w-full cursor-pointer"
          value={`#${gray}${gray}${gray}`}
          onChange={(e) => {
            const rgb = e.target.value
              .slice(1)
              .match(/../g)
              .map((n) => parseInt(n, 16) / 255);
            configure({
              value: rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722,
              brush: 'level',
            });
          }}
        />
      </label>
      <label>
        Selected depth
        <input
          aria-label="Selected depth"
          type="range"
          className="mt-2 block w-full"
          min="0"
          max="1"
          step="0.01"
          value={map.value}
          onChange={(e) =>
            configure({ value: Number(e.target.value), brush: 'level' })
          }
        />
      </label>
      <p className="font-mono">
        {map.value.toFixed(3)} → elevation{' '}
        {fit(map.value, map.low, map.high).toFixed(3)}
      </p>
      <div className="flex gap-2">
        {[0, 0.5, 1].map((value) => (
          <button
            key={value}
            className={button}
            onClick={() => configure({ value, brush: 'level' })}
          >
            {value === 0 ? 'Low' : value === 1 ? 'High' : 'Middle'}
          </button>
        ))}
      </div>
      {(['low', 'high'] as const).map((key) => (
        <label key={key}>
          {key === 'low' ? 'Low elevation' : 'High elevation'}
          <input
            aria-label={key === 'low' ? 'Low elevation' : 'High elevation'}
            key={`${key}-${map[key]}`}
            className="mt-1 w-full rounded border border-border bg-background p-1"
            type="number"
            defaultValue={map[key]}
            onBlur={(e) => configure({ [key]: Number(e.target.value) })}
          />
        </label>
      ))}
      <p className="text-muted-foreground">
        The level brush blends toward this depth. Increase strength to paint the
        chosen height directly.
      </p>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

function ScenePane({ store }: PaneProps) {
  const map = useMap(store);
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
    const compiled = compileMap(map);
    if ('diagnostics' in compiled) {
      setError(compiled.diagnostics.map((d) => d.message).join('\n'));
      return;
    }
    let player: Constructive3DPlayer,
      controls: Constructive3DViewControls,
      observer: ResizeObserver;
    try {
      // Reuse a single WebGL context through live previews; only the scene's
      // geometry/materials are replaced, and are disposed with the old player.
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
      // The player creates its cameras only when it evaluates a frame.
      // Restoring a view before resize/render silently does nothing upstream.
      if (savedView.current) controls.setView(savedView.current);
      else controls.frameScene();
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
  }, [map]);
  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <div className="p-3 text-xs text-muted-foreground">
        Constructive3D · drag to orbit · scroll to zoom · F to frame
      </div>
      <canvas
        ref={canvas}
        aria-label="Constructive3D terrain projection"
        className="min-h-0 w-full flex-1"
      />
      <p className="p-3 text-xs text-muted-foreground">
        Same elevation grid. The last drawn path is draped onto its triangles.
      </p>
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

export const depthPanes: Record<string, PaneDefinition> = {
  'depth.picker': {
    title: 'Elevation picker',
    icon: Palette,
    Visual: PickerPane,
  },
  'depth.paint': { title: 'Depth map', icon: Paintbrush, Visual: PaintPane },
  'depth.scene': {
    title: 'Constructive3D terrain',
    icon: Mountain,
    Visual: ScenePane,
  },
};
