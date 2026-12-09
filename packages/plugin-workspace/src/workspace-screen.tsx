import {
  ArrowUp,
  Boxes,
  Columns2,
  Crosshair,
  Link2,
  Pin,
  Command as CommandIcon,
  Eye,
  Redo2,
  Rows2,
  Save,
  TerminalSquare,
  Undo2,
  X,
} from 'lucide-react';
import {
  type PointerEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@constructive-io/ui/button';
import {
  EmptyState,
  SurfaceBody,
  nativeSelectClass,
  surfaceInsetClass,
} from '@constructive-io/ui/workspace-kit';

import type { Command } from './commands.ts';
import type { WorkspaceExtension } from './extension.ts';
import type {
  DesktopPlugin,
  PluginHost,
} from '@constructive-desktop/plugin-sdk';
import { keyOf, keysOf, workspaceKeyMode } from './keys.ts';
import {
  ACTIVE,
  allPanes,
  followed,
  GROUP,
  type LayoutNode,
  layoutOf,
  labelOf,
  leaderOf,
  nodeAt,
} from './model.ts';
import { CommandPalette } from './palette.tsx';
import { PaneBoundary } from './pane-boundary.ts';
import { PaneBody, PANES } from './panes/panes.tsx';
import { complete } from './parse.ts';
import { PaneHost, pluginExtension } from './plugin-pane.tsx';
import { type WorkspaceOffer, workspaceOffers } from './registry.ts';
import { PaneProvider, WorkspaceProvider } from './react.ts';
import { checkVersions } from './version.ts';
import { browserPersistence } from './browser-persistence.ts';
import {
  createWorkspaceStore,
  type Result,
  type WorkspacePersistence,
  type WorkspaceStore,
} from './store.ts';

const BUTTON =
  'inline-flex h-7 shrink-0 items-center justify-center gap-1.5 rounded-md border border-border bg-card px-2.5 text-xs font-medium shadow-2xs transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40';
const ICON_BUTTON =
  'rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

function Slot({
  host,
  onActivate,
}: {
  host: HTMLElement;
  onActivate?: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const activate = useRef(onActivate);
  activate.current = onActivate;
  useLayoutEffect(() => {
    const slot = ref.current;
    slot.appendChild(host);
    // A host surface may itself be a portal with a different React parent.
    // Listen on the DOM slot so clicking it still focuses this workspace pane.
    const focus = () => activate.current?.();
    slot.addEventListener('pointerdown', focus, true);
    return () => {
      slot.removeEventListener('pointerdown', focus, true);
      if (host.parentNode === slot) slot.removeChild(host);
    };
  }, [host]);
  // Host Panel content is a block, not a flex container. An explicit height
  // keeps the native composer/footer pinned to the bottom in frameless mode.
  return (
    <div ref={ref} className="flex size-full min-h-0 min-w-0 flex-1 flex-col" />
  );
}

export default function WorkspaceScreen({
  persistence,
  host,
  extensions: given,
  initialLayout = 'ide',
  presentation = 'tab',
}: {
  persistence?: WorkspacePersistence;
  host?: PluginHost;
  // Panes, commands and layouts other plugins add, on top of the ones plugins
  // registered themselves.
  extensions?: WorkspaceExtension[];
  // The layout the workspace opens with.
  initialLayout?: string;
  presentation?: 'tab' | 'window';
}) {
  const shell = presentation === 'window' ? host?.shell : undefined;
  const controls = !shell || shell.controls;
  const [{ extensions, refused }] = useState(() => {
    // Check versions before reading any other plugin properties.
    const { accepted, refused } = checkVersions<WorkspaceOffer>([
      ...workspaceOffers(),
      ...(given ?? []),
    ]);
    const byId = new Map<string, WorkspaceExtension>();
    for (const offer of accepted)
      byId.set(
        offer.id,
        'Screen' in offer
          ? pluginExtension(offer as DesktopPlugin)
          : (offer as WorkspaceExtension)
      );
    return { extensions: [...byId.values()], refused };
  });
  const [store] = useState<WorkspaceStore>(() => {
    const created = createWorkspaceStore({
      persistence:
        persistence ?? browserPersistence(host?.project?.id, presentation),
      extensions,
    });
    created.runLine(`layout ${initialLayout}`);
    return created;
  });
  const [definitions] = useState(() =>
    Object.assign({}, PANES, ...extensions.map((e) => e.panes))
  );
  // The screen lays out every pane, so it reads the whole workspace. A pane
  // reads only what it shows, through the hooks of ./react.ts.
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  // A command that only prints, or a save, changes the log and not the state.
  useSyncExternalStore(store.subscribe, store.log);
  const [status, setStatus] = useState<{ command?: Command; result?: Result }>(
    {}
  );
  const [line, setLine] = useState('');
  const [saveName, setSaveName] = useState('my-workspace');
  const [palette, setPalette] = useState(false);
  const bar = useRef<HTMLInputElement>(null);

  // One DOM host per pane, kept for as long as the pane exists. The layout
  // moves hosts between slots, so a pane keeps its state when it moves.
  const hosts = useRef(new Map<string, HTMLElement>());
  const panes = allPanes(state.graph);
  function hostOf(id: string) {
    let host = hosts.current.get(id);
    if (!host) {
      host = document.createElement('div');
      host.tabIndex = -1;
      host.className = 'flex min-h-0 min-w-0 flex-1 flex-col';
      hosts.current.set(id, host);
    }
    return host;
  }
  useEffect(() => {
    const live = new Set(panes.map((pane) => pane.id));
    for (const id of hosts.current.keys())
      if (!live.has(id)) hosts.current.delete(id);
  });

  function send(command: Command, source = 'click') {
    const result = store.dispatch(command, { source });
    setStatus({ command, result });
    return result;
  }

  const focusPane = (target: string) =>
    store.getSnapshot().view.focus !== target &&
    send({ name: 'pane.focus', args: { target } });

  function runLine(text: string, source = 'bar') {
    const result = store.runLine(text, { source });
    const last = store.log().at(-1);
    setStatus({
      command: result.ok || last?.source === source ? last?.command : undefined,
      result,
    });
  }

  function onKeyDown(event: globalThis.KeyboardEvent) {
    // Normal Desktop shortcuts belong to the live chat/sidebar, not the
    // experimental workspace command map. Enable it only while customizing.
    if (shell && !controls) return;
    const target = event.target as HTMLElement;
    const typing = target.closest?.(
      'input, textarea, select, [contenteditable]'
    );
    const key = keyOf(event);
    // While typing, plain keys are text and undo belongs to the text field.
    if (typing && (!/^(mod|alt)\+/.test(key) || /\+z$/.test(key))) return;
    // Enter and Space on a focused button or link press it.
    if (
      (key === 'enter' || key === 'space') &&
      target.closest?.('button, a[href]')
    )
      return;
    const line = keysOf(store.getSnapshot().graph)[key];
    if (line) {
      event.preventDefault();
      const result = store.runLine(line, { source: 'key' });
      setStatus({ command: store.log().at(-1)?.command, result });
    } else if (key === 'mod+k') {
      // Unless the workspace bound the key to something else, above.
      event.preventDefault();
      setPalette((open) => !open);
    } else if (key === ':' && !typing) {
      event.preventDefault();
      bar.current?.focus();
    }
  }

  // On the document, so shortcuts still work when focus falls back to the
  // page, as it does after clicking a button that then disables itself.
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const pane = allPanes(state.graph).find(
      (p) => p.address === state.view.focus
    );
    const host = pane && hosts.current.get(pane.id);
    if (!host || host.contains(document.activeElement)) return;
    // Directional focus is real keyboard focus, not just a highlighted border.
    const input = host.querySelector<HTMLElement>(
      '[data-workspace-focus], .cm-content, canvas, textarea, input:not([type="file"])'
    );
    (input ?? host).focus({ preventScroll: true });
  }, [state.view.focus]);
  const keys = useRef(onKeyDown);
  keys.current = onKeyDown;
  useEffect(() => {
    const workspaceKeys = (event: globalThis.KeyboardEvent) => {
      if (!root.current?.getClientRects().length) return;
      if (
        event.target !== document.body &&
        !root.current.contains(event.target as Node)
      )
        return;
      if (shell && !controls) return;
      const state = store.getSnapshot();
      if (
        event.ctrlKey &&
        !event.altKey &&
        !event.metaKey &&
        event.key.toLowerCase() === 'w'
      ) {
        event.preventDefault();
        event.stopPropagation();
        store.runLine('keys.mode workspace', { source: 'key' });
      } else if (workspaceKeyMode(state)) {
        event.preventDefault();
        event.stopPropagation();
        const direction = { h: 'left', j: 'down', k: 'up', l: 'right' }[
          event.key
        ];
        const pane = allPanes(state.graph).find(
          (p) => p.address === state.view.focus
        );
        store.runLine('keys.mode pane', { source: 'key' });
        if (direction)
          store.runLine(`keys.navigate ${direction}`, { source: 'key' });
        else if ((event.key === 's' || event.key === 'v') && pane)
          store.dispatch(
            {
              name: 'pane.split',
              args: {
                direction: event.key === 's' ? 'column' : 'row',
                kind: pane.kind,
              },
            },
            { source: 'key' }
          );
        else if (event.key === 'w')
          store.runLine('focus next', { source: 'key' });
      }
    };
    const listen = (event: globalThis.KeyboardEvent) => {
      const target = event.target as Node;
      // A pane that handled the key itself (an editor's own undo) keeps it.
      if (event.defaultPrevented) return;
      // A workspace the host has hidden (another tab is showing) takes no keys.
      if (!root.current?.getClientRects().length) return;
      if (target === document.body || root.current?.contains(target))
        keys.current(event);
    };
    const editorKeys = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const target = event.target as HTMLElement;
      if (!target.closest?.('.cm-editor')) return;
      // Only CodeMirror needs reserved Workspace keys before its keymap.
      // Other plugin panes retain first refusal (e.g. the Flows canvas undo).
      listen(event);
      if (event.defaultPrevented) event.stopPropagation();
    };
    document.addEventListener('keydown', workspaceKeys, true);
    document.addEventListener('keydown', editorKeys, true);
    document.addEventListener('keydown', listen);
    return () => {
      document.removeEventListener('keydown', editorKeys, true);
      document.removeEventListener('keydown', workspaceKeys, true);
      document.removeEventListener('keydown', listen);
    };
  }, []);

  function startResize(
    event: PointerEvent<HTMLDivElement>,
    node: LayoutNode & { type: 'split' },
    at: number
  ) {
    event.preventDefault();
    const handle = event.currentTarget;
    const before = handle.previousElementSibling as HTMLElement;
    const after = handle.nextElementSibling as HTMLElement;
    const row = node.direction === 'row';
    const start = row ? event.clientX : event.clientY;
    const a = row ? before.offsetWidth : before.offsetHeight;
    const b = row ? after.offsetWidth : after.offsetHeight;
    const weight = node.sizes[at] + node.sizes[at + 1];
    let sizes = node.sizes;
    // The drag writes sizes straight to the two frames. Setting the prop at
    // the end stores what is already on screen, so nothing redraws.
    const move = (moved: globalThis.PointerEvent) => {
      const delta = (row ? moved.clientX : moved.clientY) - start;
      const first = Math.min(a + b - 60, Math.max(60, a + delta));
      sizes = node.sizes.map((size, index) =>
        index === at
          ? +((weight * first) / (a + b)).toFixed(4)
          : index === at + 1
            ? +((weight * (a + b - first)) / (a + b)).toFixed(4)
            : size
      );
      before.style.flex = `${sizes[at]} 1 0%`;
      after.style.flex = `${sizes[at + 1]} 1 0%`;
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      if (sizes === node.sizes) return;
      const result = send(
        {
          name: 'node.set',
          args: { target: node.address, prop: 'sizes', value: sizes },
        },
        'drag'
      );
      // A refused size leaves the state as it was, so show that again.
      if (!result.ok) {
        before.style.flex = `${node.sizes[at]} 1 0%`;
        after.style.flex = `${node.sizes[at + 1]} 1 0%`;
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
  }

  function frame(
    node: LayoutNode,
    size: number,
    bodyOnly = false,
    // The tab group the pane is the shown tab of.
    tabs?: LayoutNode[]
  ): ReactNode {
    if (node.type === 'tabs' && (!shell || bodyOnly)) {
      const tab = node.children.find((child) => child.name === node.active);
      return tab ? frame(tab, size, bodyOnly, node.children) : null;
    }
    if (shell && !bodyOnly) {
      const { Pane, Split } = shell;
      const total =
        node.type === 'split' ? node.sizes.reduce((a, b) => a + b, 0) : 1;
      const body =
        node.type === 'split' ? (
          <Split
            id={node.address}
            direction={node.direction}
            paneIds={node.children.map((child) =>
              child.type === 'pane' ? child.id : child.address
            )}
            sizes={node.sizes.map((weight) => (weight / total) * 100)}
            onResize={(sizes) => {
              // Collapse is host UI state, not a zero-sized workspace pane.
              if (sizes.some((value) => value <= 0)) return;
              if (
                sizes.every(
                  (value, index) =>
                    Math.abs(value - (node.sizes[index] / total) * 100) < 0.1
                )
              )
                return;
              send(
                {
                  name: 'node.set',
                  args: { target: node.address, prop: 'sizes', value: sizes },
                },
                'drag'
              );
            }}
          >
            {node.children.map((child, index) =>
              frame(child, (node.sizes[index] / total) * 100)
            )}
          </Split>
        ) : (
          frame(node, 100, true)
        );
      const shown =
        node.type === 'tabs'
          ? node.children.find((child) => child.name === node.active)
          : node;
      return (
        <Pane
          key={node.type === 'pane' ? node.id : node.address}
          id={node.type === 'pane' ? node.id : node.address}
          size={size}
          surfaceId={
            shown?.type === 'pane'
              ? definitions[shown.kind]?.surfaceId
              : undefined
          }
        >
          {body}
        </Pane>
      );
    }
    const style = { flex: `${size} 1 0%` };
    if (node.type === 'split') {
      const sizes = node.sizes;
      const row = node.direction === 'row';
      return (
        <div
          key={node.address}
          style={style}
          className={`flex min-h-0 min-w-0 ${row ? '' : 'flex-col'}`}
        >
          {node.children.flatMap((child, index) => [
            index > 0 && (
              <div
                key={`${child.address}:handle`}
                role="separator"
                aria-label={`Resize ${node.name}`}
                className={`shrink-0 rounded-full bg-transparent transition-colors hover:bg-primary/40 ${row ? 'w-2 cursor-col-resize' : 'h-2 cursor-row-resize'}`}
                onPointerDown={(event) => startResize(event, node, index - 1)}
              />
            ),
            frame(child, sizes[index]),
          ])}
        </div>
      );
    }
    const focused = state.view.focus === node.address;
    const focusIt = () =>
      !focused && send({ name: 'pane.focus', args: { target: node.address } });
    const border = focused
      ? 'outline-2 -outline-offset-2 outline-primary/50'
      : '';
    if (node.type === 'group')
      return (
        <div
          key={node.address}
          style={style}
          data-pane={node.address}
          className={`flex min-h-0 min-w-0 flex-col items-center justify-center gap-2 rounded-xl border border-border bg-card ${border}`}
          onMouseDownCapture={focusIt}
          onFocusCapture={focusIt}
          onDoubleClick={() =>
            send({ name: 'nav.enter', args: { target: node.address } })
          }
        >
          <Boxes className="size-6 text-muted-foreground" />
          <p className="text-sm font-medium">{node.name}</p>
          <p className="text-xs text-muted-foreground">
            Group of {node.panes} panes. Press Enter to go in, U to come back.
          </p>
        </div>
      );
    if (node.type !== 'pane') return null;
    const definition = definitions[node.kind];
    if (shell && definition?.surfaceId && !controls)
      return <Slot host={hostOf(node.id)} onActivate={focusIt} />;
    const Icon = definition?.icon ?? Boxes;
    const terminal = node.context.renderer === 'terminal';
    const at = { target: node.address };
    const leader = node.context.process ? leaderOf(state, node) : null;
    const linked = panes.find((p) => p.id === node.context.linkTo);
    return (
      <section
        key={node.address}
        style={style}
        data-pane={node.address}
        aria-label={`${node.name} pane`}
        className={`${surfaceInsetClass} flex min-h-0 min-w-0 flex-col rounded-xl bg-card shadow-card ${shell ? 'h-full' : ''} ${border}`}
        onMouseDownCapture={focusIt}
        onFocusCapture={focusIt}
      >
        <SurfaceBody className="flex min-h-0 flex-1 flex-col">
          <header className="flex min-h-9 max-h-full shrink-0 flex-wrap items-center gap-2 overflow-auto border-b border-dashed border-border bg-muted/30 px-3 py-1 text-xs">
            <Icon className="size-3.5 shrink-0 text-muted-foreground" />
            {tabs ? (
              <div role="tablist" className="flex min-w-0 items-center gap-0.5">
                {tabs.map(
                  (tab) =>
                    tab.type === 'pane' && (
                      <span
                        key={tab.id}
                        className={`flex min-w-0 items-center rounded-md ${tab.address === node.address ? 'bg-card shadow-2xs' : 'text-muted-foreground hover:bg-muted'}`}
                      >
                        <button
                          type="button"
                          role="tab"
                          aria-selected={tab.address === node.address}
                          title={
                            tab.context.preview
                              ? 'Preview: the next file you click opens here. Double-click to keep it.'
                              : tab.context.resource?.id
                          }
                          className={`truncate px-2 py-0.5 font-medium ${tab.context.preview ? 'italic' : ''}`}
                          onClick={() =>
                            send({
                              name: 'pane.focus',
                              args: { target: tab.address },
                            })
                          }
                          onDoubleClick={() =>
                            send({
                              name: 'pane.pin',
                              args: { target: tab.address },
                            })
                          }
                        >
                          {labelOf(tab)}
                        </button>
                        <button
                          type="button"
                          className="rounded p-0.5 text-muted-foreground hover:text-foreground"
                          title={`Close ${labelOf(tab)}`}
                          aria-label={`Close ${labelOf(tab)}`}
                          onClick={() =>
                            send({
                              name: 'pane.close',
                              args: { target: tab.address },
                            })
                          }
                        >
                          <X className="size-3" />
                        </button>
                      </span>
                    )
                )}
              </div>
            ) : (
              <span
                className={`truncate font-medium ${node.context.preview ? 'italic' : ''}`}
                onDoubleClick={() =>
                  node.context.preview && send({ name: 'pane.pin', args: at })
                }
              >
                {labelOf(node)}
              </span>
            )}
            {state.view.target === node.id && (
              <span title="Files you open go here" data-target="">
                <Crosshair className="size-3 shrink-0 text-primary" />
              </span>
            )}
            {node.context.process && (
              <span
                className="flex shrink-0 items-center gap-1 rounded bg-primary/10 px-1 text-[10px] text-primary"
                title={
                  node.context.process === ACTIVE
                    ? 'Follows whichever pane is in use'
                    : 'Follows one pane'
                }
                data-follower={leader?.address ?? ''}
              >
                <Link2 className="size-3" />
                {node.context.process === ACTIVE ? 'active: ' : ''}
                {leader ? labelOf(leader) : 'nothing'}
              </span>
            )}
            {linked && (
              <span
                className="shrink-0 rounded bg-muted px-1 text-[10px] text-muted-foreground"
                title="Files opened from this pane go to that pane"
              >
                opens in {labelOf(linked)}
              </span>
            )}
            {!node.context.process && node.context.cwd && (
              <span
                className="truncate rounded bg-muted px-1 font-mono text-[10px] text-muted-foreground"
                title="This pane's folder"
              >
                {node.context.cwd}
              </span>
            )}
            <span className="flex-1" />
            {node.context.process && (
              <button
                type="button"
                className={ICON_BUTTON}
                title={
                  node.context.process === ACTIVE
                    ? 'Stay on the pane shown now'
                    : 'Follow the pane in use again'
                }
                aria-pressed={node.context.process !== ACTIVE}
                disabled={!leader}
                onClick={() =>
                  send({
                    name: 'pane.follow',
                    args: {
                      ...at,
                      leader:
                        node.context.process === ACTIVE
                          ? leader?.address
                          : 'active',
                    },
                  })
                }
              >
                <Pin
                  className={`size-3.5 ${node.context.process === ACTIVE ? '' : 'text-primary'}`}
                />
              </button>
            )}
            {node.kind !== 'terminal' && definition?.text && (
              <button
                type="button"
                className={ICON_BUTTON}
                title={
                  terminal ? 'Show as a visual view' : 'Show as a terminal'
                }
                onClick={() =>
                  send({
                    name: 'pane.setRenderer',
                    args: { ...at, renderer: terminal ? 'visual' : 'terminal' },
                  })
                }
              >
                {terminal ? (
                  <Eye className="size-3.5" />
                ) : (
                  <TerminalSquare className="size-3.5" />
                )}
              </button>
            )}
            <button
              type="button"
              className={ICON_BUTTON}
              title="Split right"
              onClick={() =>
                send({ name: 'pane.split', args: { ...at, direction: 'row' } })
              }
            >
              <Columns2 className="size-3.5" />
            </button>
            <button
              type="button"
              className={ICON_BUTTON}
              title="Split down"
              onClick={() =>
                send({
                  name: 'pane.split',
                  args: { ...at, direction: 'column' },
                })
              }
            >
              <Rows2 className="size-3.5" />
            </button>
            <button
              type="button"
              className={ICON_BUTTON}
              title="Close"
              onClick={() => send({ name: 'pane.close', args: at })}
            >
              <X className="size-3.5" />
            </button>
          </header>
          <Slot host={hostOf(node.id)} onActivate={focusIt} />
        </SurfaceBody>
      </section>
    );
  }

  const layout = layoutOf(state.graph, state.view.scope);
  const hints = line ? complete(line, state, store.registry).slice(0, 10) : [];
  const focusedGroup =
    state.view.focus && nodeAt(state.graph, state.view.focus)?.type === GROUP;
  const result = status.result;

  const screen = (
    <PaneHost value={host ?? null}>
      <div
        className="relative flex h-full min-h-0 w-full flex-col bg-muted/30 text-foreground outline-none"
        ref={root}
        tabIndex={0}
      >
        {refused.length > 0 && (
          <ul
            role="alert"
            className="shrink-0 border-b border-border px-3 py-1.5 text-xs text-destructive"
          >
            {refused.map(({ reason }, index) => (
              <li key={index}>Not loaded: {reason}</li>
            ))}
          </ul>
        )}
        {controls && (
          <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border bg-card px-3 py-2">
            {shell && (
              <button type="button" className={BUTTON} onClick={shell.exit}>
                Return to Desktop
              </button>
            )}
            <button
              type="button"
              className={BUTTON}
              disabled={state.view.scope === '/'}
              onClick={() => send({ name: 'nav.up' })}
            >
              <ArrowUp className="size-3.5" /> Up
            </button>
            <span
              className="font-mono text-xs text-muted-foreground"
              title="The group on screen"
            >
              {state.view.scope}
            </span>
            <span className="mx-1 h-4 w-px bg-border" />
            <span className="text-xs text-muted-foreground">Layouts</span>
            {Object.entries(store.layouts).map(([name, { summary }]) => (
              <button
                key={name}
                type="button"
                className={BUTTON}
                title={summary}
                onClick={() =>
                  send({ name: 'workspace.layout', args: { name } })
                }
              >
                {name}
              </button>
            ))}
            <span className="flex-1" />
            <button
              type="button"
              className={BUTTON}
              title="Search every command (Ctrl+K)"
              onClick={() => setPalette(true)}
            >
              <CommandIcon className="size-3.5" /> Commands
            </button>
            <button
              type="button"
              className={BUTTON}
              disabled={!store.canUndo()}
              onClick={() => send({ name: 'history.undo' })}
            >
              <Undo2 className="size-3.5" /> Undo
            </button>
            <button
              type="button"
              className={BUTTON}
              disabled={!store.canRedo()}
              onClick={() => send({ name: 'history.redo' })}
            >
              <Redo2 className="size-3.5" /> Redo
            </button>
            <input
              aria-label="Name to save the workspace under"
              className="h-7 w-28 rounded-md border border-input bg-card px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
              value={saveName}
              onChange={(event) => setSaveName(event.target.value)}
            />
            <button
              type="button"
              className={BUTTON}
              disabled={!saveName.trim()}
              onClick={() =>
                send({
                  name: 'workspace.save',
                  args: { name: saveName.trim() },
                })
              }
            >
              <Save className="size-3.5" /> Save
            </button>
            <select
              aria-label="Load a saved workspace"
              className={`${nativeSelectClass} h-7 text-xs`}
              value=""
              onChange={(event) =>
                event.target.value &&
                send({
                  name: 'workspace.load',
                  args: { name: event.target.value },
                })
              }
            >
              <option value="">Load…</option>
              {store.saved().map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>
        )}

        <div
          className={shell ? 'flex min-h-0 flex-1' : 'flex min-h-0 flex-1 p-2'}
        >
          {layout ? (
            shell ? (
              <shell.Split
                id="workspace-root"
                direction="row"
                paneIds={[layout.type === 'pane' ? layout.id : layout.address]}
                sizes={[100]}
                onResize={() => {}}
              >
                {[frame(layout, 100)]}
              </shell.Split>
            ) : (
              frame(layout, 1)
            )
          ) : (
            <div className="m-auto">
              <EmptyState
                icon={Boxes}
                title="Make this workspace yours"
                description="Add a pane to get started, or choose a layout above."
                action={
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => runLine('insert right terminal')}
                  >
                    Add a terminal
                  </Button>
                }
              />
            </div>
          )}
        </div>

        {controls && (
          <div className="shrink-0 border-t border-border bg-card px-3 py-2 font-mono text-xs">
            {hints.length > 0 && (
              <p className="mb-1 flex flex-wrap gap-x-3 text-primary">
                {hints.map((hint) => (
                  <span key={hint.value}>{hint.value}</span>
                ))}
              </p>
            )}
            <label className="flex items-center gap-2">
              <span className="text-primary">
                {state.view.focus ?? state.view.scope} &gt;
              </span>
              <input
                ref={bar}
                aria-label="Workspace command line"
                className="min-w-0 flex-1 bg-transparent outline-none"
                placeholder='split column terminal --cwd /workspace/apps/api    (Tab completes, try "help")'
                spellCheck={false}
                value={line}
                onChange={(event) => setLine(event.target.value)}
                onKeyDown={(event) => {
                  // Only the bare key: mod+enter may be bound to a command.
                  if (keyOf(event) === 'enter' && line.trim()) {
                    runLine(line);
                    setLine('');
                  } else if (event.key === 'Tab') {
                    event.preventDefault();
                    if (hints.length === 1)
                      setLine(
                        `${line.replace(/[^\s;]*$/, '')}${hints[0].value} `
                      );
                  } else if (event.key === 'Escape') event.currentTarget.blur();
                }}
              />
              {focusedGroup && (
                <span className="text-muted-foreground">
                  Enter: go into the group
                </span>
              )}
            </label>
            {result && (
              <pre
                className={`mt-1 max-h-32 overflow-auto whitespace-pre-wrap ${result.ok === false ? 'text-destructive' : 'text-muted-foreground'}`}
              >
                {result.ok === false
                  ? [result.output, result.error.message]
                      .filter(Boolean)
                      .join('\n')
                  : (result.output ??
                    (status.command ? JSON.stringify(status.command) : ''))}
              </pre>
            )}
          </div>
        )}

        {palette && (
          <CommandPalette
            registry={store.registry}
            keys={keysOf(state.graph)}
            state={state}
            onClose={() => {
              setPalette(false);
              root.current?.focus();
            }}
            onChoose={(item) => {
              setPalette(false);
              if (item.needsArgs) {
                setLine(`${item.line} `);
                bar.current?.focus();
              } else {
                runLine(item.line, 'palette');
                root.current?.focus();
              }
            }}
          />
        )}

        {panes.map((pane) =>
          createPortal(
            // A portal's events reach its React parent, not the pane frame its
            // host sits in, so the body reports its own focus.
            <div
              className="flex min-h-0 min-w-0 flex-1 flex-col"
              // A press or a key that lands in a pane makes it the one in use.
              onMouseDownCapture={() => focusPane(pane.address)}
              onFocusCapture={() => focusPane(pane.address)}
            >
              <PaneBoundary
                // Switching between a pane's visual and its text form clears a
                // failure of the other one.
                key={
                  pane.context.renderer === 'terminal' &&
                  pane.kind !== 'terminal' &&
                  definitions[pane.kind]?.text
                    ? 'text'
                    : 'visual'
                }
                title={definitions[pane.kind]?.title ?? pane.name}
              >
                <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-auto">
                  <PaneProvider id={pane.id}>
                    <PaneBody
                      store={store}
                      pane={followed(state, pane)}
                      definitions={definitions}
                    />
                  </PaneProvider>
                </div>
              </PaneBoundary>
            </div>,
            hostOf(pane.id),
            pane.id
          )
        )}
      </div>
    </PaneHost>
  ); // The hooks of ./react.ts work anywhere under the screen.
  return <WorkspaceProvider store={store}>{screen}</WorkspaceProvider>;
}
