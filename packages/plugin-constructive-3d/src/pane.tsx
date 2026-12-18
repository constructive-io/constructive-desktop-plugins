import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { WebGLRenderer } from 'three';
import * as viewer from '@constructive-3d/threejs';
import { fromStorageGraph } from '@constructive-3d/core';
import {
  nodeAt,
  type Json,
  type PaneProps,
} from '@constructive-desktop/plugin-workspace/kit';
import { editorView, sceneOf } from './state.ts';
import { SAMPLE } from './scene.ts';
import { editRequest } from './input.ts';
import { fileCommand } from './files.ts';
import { playbackOf, restorePlayback, type Playback } from './playback.ts';

const button = 'rounded border border-border px-2 py-1 text-xs hover:bg-muted';
const download = (name: string, value: unknown) => {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' })
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

export function Constructive3DPane({ store, pane }: PaneProps) {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const canvas = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const runtime = useRef<viewer.Constructive3DViewControls>(null);
  const playback = useRef<viewer.Constructive3DPlayer>(null);
  const syncing = useRef(false);
  const renderer = useRef<WebGLRenderer>(null);
  const flushView = useRef<() => void>(null);
  const address = useRef(pane.address);
  address.current = pane.address;
  const [error, setError] = useState('');
  const [source, setSource] = useState<string | null>(null);
  const view = editorView(state, pane);
  const saved = nodeAt(state.graph, `${pane.address}/scene`);
  const hash = saved ? store.hash(`${pane.address}/scene`) : '';
  const active = state.view.focus === pane.address;

  function send(name: string, args: Record<string, Json> = {}) {
    const result = store.dispatch(
      { name, args: { ...args, target: address.current } },
      { source: 'c3d' }
    );
    setError(result.ok === false ? result.error.message : '');
    return result;
  }

  useEffect(
    () => () => {
      renderer.current?.dispose();
      renderer.current = null;
    },
    []
  );
  useEffect(() => {
    const scene = sceneOf(store.getSnapshot(), pane);
    if (!scene) return;
    const compiled = fromStorageGraph(scene);
    if ('diagnostics' in compiled) {
      setError(compiled.diagnostics.map((d) => d.message).join('\n'));
      return;
    }
    let player: viewer.Constructive3DPlayer;
    let controls: viewer.Constructive3DViewControls;
    let resize: ResizeObserver;
    let hud: viewer.Constructive3DOverlay;
    let viewTimer: ReturnType<typeof setTimeout>;
    const off: (() => void)[] = [];
    const saveViewNow = () => {
      clearTimeout(viewTimer);
      if (syncing.current || !controls) return;
      const { selection: _selection, ...current } = controls.getViewerState();
      const value = JSON.parse(
        JSON.stringify({ ...current, ...playbackOf(player) })
      );
      if (
        JSON.stringify(editorView(store.getSnapshot(), pane).viewer) !==
        JSON.stringify(value)
      )
        send('c3d.view', { viewer: value });
    };
    // Flying redraws every frame; persist after movement, not a graph per frame.
    const saveView = () => {
      if (syncing.current) return;
      clearTimeout(viewTimer);
      viewTimer = setTimeout(saveViewNow, 150);
    };
    flushView.current = saveViewNow;
    const resultOf = (
      result: ReturnType<typeof send>
    ): viewer.Constructive3DEditResult =>
      result.ok === false
        ? { ok: false, error: result.error.message }
        : { ok: true };
    const edit = (line: string, path?: string) => {
      saveViewNow();
      return resultOf(send('c3d.edit', { line, ...(path ? { path } : {}) }));
    };
    try {
      renderer.current ??= new WebGLRenderer({
        canvas: canvas.current,
        antialias: true,
      });
      player = new viewer.Constructive3DPlayer(compiled.value, {
        renderer: renderer.current,
        onFrame: saveView,
      });
      playback.current = player;
      controls = new viewer.Constructive3DViewControls(player, canvas.current, {
        keyTarget: canvas.current,
        preset: 'vi',
        enabled: store.getSnapshot().view.focus === address.current,
        onEdit: (request) => {
          saveViewNow();
          const result = editRequest(store, address.current, request, () =>
            hud?.openPalette('add ')
          );
          setError(result.ok ? '' : (result.error ?? 'Edit failed.'));
          return result;
        },
      });
      runtime.current = controls;
      off.push(store.beforeCapture(saveViewNow));
      const fit = () => {
        const r = canvas.current.getBoundingClientRect();
        renderer.current.setSize(
          Math.max(1, Math.round(r.width * devicePixelRatio)),
          Math.max(1, Math.round(r.height * devicePixelRatio)),
          false
        );
        player.renderFrame(player.getFrame());
      };
      fit();
      const current = editorView(store.getSnapshot(), pane);
      if (current.viewer) {
        controls.setViewerState({
          ...(current.viewer as unknown as viewer.Constructive3DViewerState),
          selection: current.selection || undefined,
        });
        restorePlayback(player, current.viewer as Partial<Playback>);
      } else if (!compiled.value.view?.camera) controls.frameScene();
      controls.select(current.selection || undefined);
      resize = new ResizeObserver(fit);
      resize.observe(canvas.current);
      const palette = new viewer.Constructive3DCommandPalette({
        controls,
        edit,
        history: null,
      });
      hud = viewer.mountConstructive3DOverlay(
        overlay.current,
        controls,
        palette
      );
      controls.setMode(current.mode ?? 'normal');
      off.push(
        controls.on('mode', ({ mode }) => {
          // The palette is transient UI; all stable modes belong to the pane.
          if (!syncing.current && mode !== 'command')
            send('c3d.mode', { mode });
        })
      );
      off.push(
        controls.on('selection', ({ path }) => {
          if (!syncing.current) send('c3d.select', { path: path ?? '' });
        })
      );
      off.push(
        controls.on('open-graph', ({ path }) => {
          if (path) send('c3d.select', { path });
          send('c3d.graph');
        })
      );
      off.push(controls.on('view', saveView));
      off.push(controls.on('display', saveView));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
    return () => {
      clearTimeout(viewTimer);
      if (flushView.current === saveViewNow) flushView.current = null;
      off.forEach((stop) => stop());
      hud?.dispose();
      resize?.disconnect();
      controls?.dispose();
      runtime.current = null;
      playback.current = null;
      player?.dispose();
    };
  }, [hash]);

  useEffect(() => {
    runtime.current?.setEnabled(active);
    syncing.current = true;
    if (active) runtime.current?.setMode(view.mode ?? 'normal');
    else if (runtime.current?.mode === 'command')
      runtime.current.setMode('normal');
    runtime.current?.select(view.selection || undefined);
    syncing.current = false;
  }, [active, view.selection, view.mode]);

  useEffect(() => {
    if (!view.viewer || !runtime.current || !playback.current) return;
    const { selection: _selection, ...current } =
      runtime.current.getViewerState();
    if (
      JSON.stringify({ ...current, ...playbackOf(playback.current) }) ===
      JSON.stringify(view.viewer)
    )
      return;
    syncing.current = true;
    try {
      runtime.current.setViewerState({
        ...(view.viewer as unknown as viewer.Constructive3DViewerState),
        selection: view.selection || undefined,
      });
      restorePlayback(playback.current, view.viewer as Partial<Playback>);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      syncing.current = false;
    }
  }, [view.viewer]);

  useEffect(() => {
    if (active) canvas.current?.focus({ preventScroll: true });
  }, [active]);

  async function importFile(selected: File) {
    try {
      const result = store.dispatch(
        await fileCommand(selected, address.current),
        {
          source: 'c3d',
        }
      );
      setError(result.ok === false ? result.error.message : '');
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-1.5 border-b border-border p-2">
        <button className={button} onClick={() => file.current.click()}>
          Open file
        </button>
        <button
          className={button}
          onClick={() => {
            download('workspace.fbp', store.capture().graph);
          }}
        >
          Save workspace
        </button>
        <button
          className={button}
          onClick={() =>
            download('scene.fbp', sceneOf(store.getSnapshot(), pane))
          }
        >
          Export scene
        </button>
        <button className={button} onClick={() => setSource(SAMPLE)}>
          Import scene text
        </button>
        <button className={button} onClick={() => send('c3d.graph')}>
          Open in graph
        </button>
        <input
          ref={file}
          type="file"
          className="hidden"
          accept=".fbp,.json,.c3d"
          onChange={(e) => {
            const selected = e.target.files?.[0];
            if (selected) void importFile(selected);
            e.target.value = '';
          }}
        />
      </div>
      <div className="relative min-h-0 flex-1">
        <canvas
          ref={canvas}
          tabIndex={0}
          aria-label="Constructive3D scene editor"
          className="h-full w-full outline-none"
          onKeyDownCapture={(e) => {
            if (!active && !e.ctrlKey) {
              e.preventDefault();
              e.stopPropagation();
            }
          }}
          onPointerDown={(e) => e.currentTarget.focus()}
          onPointerUp={() => flushView.current?.()}
          onKeyUp={() => flushView.current?.()}
          onBlur={() => flushView.current?.()}
        />
        <div ref={overlay} className="pointer-events-none absolute inset-0" />
      </div>
      <div className="border-t border-border px-3 py-1 text-xs text-muted-foreground">
        {view.selection || 'Constructive3D'} ·{' '}
        {active ? 'Active pane' : 'Inactive'} · : commands · ? keys · Ctrl+W
        then h/j/k/l: panes, s/v: split
      </div>
      {source !== null && (
        <div
          role="dialog"
          aria-label="Import Constructive3D scene text"
          className="absolute inset-3 z-50 flex flex-col gap-2 rounded border border-border bg-background p-3"
        >
          <p className="text-sm">Replace scene from Constructive3D text</p>
          <textarea
            aria-label="Constructive3D source"
            className="min-h-0 flex-1 resize-none bg-muted p-2 font-mono text-xs"
            value={source}
            onChange={(e) => setSource(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                setSource(null);
              }
            }}
          />
          <div className="flex gap-2">
            <button
              className={button}
              onClick={() => {
                if (send('c3d.source', { text: source }).ok) setSource(null);
              }}
            >
              Replace scene
            </button>
            <button className={button} onClick={() => setSource(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="absolute left-3 right-3 top-14 z-50 rounded border border-destructive bg-background p-3 text-xs text-destructive"
        >
          {error}
          <button
            className="float-right"
            aria-label="Dismiss error"
            onClick={() => setError('')}
          >
            ×
          </button>
        </div>
      )}
    </div>
  );
}
