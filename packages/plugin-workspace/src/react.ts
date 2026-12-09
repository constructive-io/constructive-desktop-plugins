import {
  createContext,
  createElement,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import type { Command, Executed } from './commands.ts';
import type { DefinedCommand, InputOf, ArgShape } from './define.ts';
import {
  allPanes,
  type PaneContext,
  type PaneEntry,
  type WorkspaceState,
} from './model.ts';
import type { LogEntry, WorkspaceStore } from './store.ts';

// The workspace for React. The store stays the one place state lives; these
// hooks read it with useSyncExternalStore, so a component renders again only
// when what it selected changed, and they are safe with concurrent rendering.
//
//   <WorkspaceProvider store={store}>...</WorkspaceProvider>
//
//   const focus = useWorkspace((state) => state.view.focus);
//   const cwd = usePaneContext('cwd');
//   const split = useCommand(splitPane);
//   split({ direction: 'row' });

const StoreContext = createContext<WorkspaceStore | null>(null);
// The id of the pane a component is in, when it is in one.
const PaneContextId = createContext<string | null>(null);

export function WorkspaceProvider({
  store,
  children,
}: {
  store: WorkspaceStore;
  children?: ReactNode;
}) {
  return createElement(StoreContext.Provider, { value: store }, children);
}

// Wraps what one pane renders, so the hooks inside know which pane it is.
// The workspace does this for every registered pane.
export function PaneProvider({
  id,
  children,
}: {
  id: string;
  children?: ReactNode;
}) {
  return createElement(PaneContextId.Provider, { value: id }, children);
}

export function useWorkspaceStore(): WorkspaceStore {
  const store = useContext(StoreContext);
  if (!store)
    throw new Error('This hook is used outside of a <WorkspaceProvider>.');
  return store;
}

export function shallowEqual<T>(a: T, b: T): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    Array.isArray(a) === Array.isArray(b) &&
    keys.every(
      (key) =>
        Object.hasOwn(b, key) &&
        Object.is(
          (a as Record<string, unknown>)[key],
          (b as Record<string, unknown>)[key]
        )
    )
  );
}

// Reads one thing out of the workspace. The component renders again when
// that thing changes, and not when anything else does. A selector that makes
// a new object or array each time takes `shallowEqual` (or its own test) as
// the second argument.
export function useWorkspace<Selected>(
  selector: (state: WorkspaceState) => Selected,
  isEqual: (a: Selected, b: Selected) => boolean = Object.is
): Selected {
  const store = useWorkspaceStore();
  const cache = useRef<{
    state: WorkspaceState;
    selector: (state: WorkspaceState) => Selected;
    value: Selected;
  } | null>(null);
  const read = () => {
    const state = store.getSnapshot();
    const last = cache.current;
    if (last && last.state === state && last.selector === selector)
      return last.value;
    const next = selector(state);
    // Keep the value that was handed out when the new one is equal to it,
    // so React sees no change.
    const value = last && isEqual(last.value, next) ? last.value : next;
    cache.current = { state, selector, value };
    return value;
  };
  return useSyncExternalStore(store.subscribe, read, read);
}

const samePane = (a: PaneEntry | null, b: PaneEntry | null) =>
  a === b ||
  (!!a &&
    !!b &&
    a.id === b.id &&
    a.address === b.address &&
    a.kind === b.kind &&
    JSON.stringify(a.context) === JSON.stringify(b.context));

// The pane this component is in: its address, kind and context. Null when
// the pane was just closed.
export function usePane(): PaneEntry | null {
  const id = useContext(PaneContextId);
  if (id === null)
    throw new Error('usePane is used outside of a pane of the workspace.');
  return useWorkspace(
    (state) => allPanes(state.graph).find((pane) => pane.id === id) ?? null,
    samePane
  );
}

// One field of the pane's context: its folder, its resource, its renderer.
export function usePaneContext<Key extends keyof PaneContext>(
  key: Key
): PaneContext[Key] {
  const id = useContext(PaneContextId);
  if (id === null)
    throw new Error(
      'usePaneContext is used outside of a pane of the workspace.'
    );
  return useWorkspace(
    (state) =>
      allPanes(state.graph).find((pane) => pane.id === id)?.context[key],
    (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b)
  );
}

export type DispatchOptions = { source?: string };

// Sends a command. In a pane the command acts on that pane, unless its
// arguments name another.
export function useDispatch(): (
  command: Command,
  options?: DispatchOptions
) => Executed {
  const store = useWorkspaceStore();
  const id = useContext(PaneContextId);
  return useCallback(
    (command, options) => {
      const pane =
        id === null
          ? undefined
          : allPanes(store.getSnapshot().graph).find((p) => p.id === id);
      return store.dispatch(command, {
        source: options?.source ?? (pane ? 'pane' : 'ui'),
        ...(pane ? { focus: pane.address } : {}),
      });
    },
    [store, id]
  );
}

type Creator<Shape extends ArgShape> = DefinedCommand<Shape>;
type Run<Shape extends ArgShape, Result> = keyof InputOf<Shape> extends never
  ? (args?: InputOf<Shape>) => Result
  : {} extends InputOf<Shape>
    ? (args?: InputOf<Shape>) => Result
    : (args: InputOf<Shape>) => Result;

// A function that runs one command, with its arguments typed:
//
//   const open = useCommand(openFile);
//   <button onClick={() => open({ path })} />
export function useCommand<Shape extends ArgShape>(
  command: Creator<Shape>
): Run<Shape, Executed> {
  const dispatch = useDispatch();
  return useCallback(
    (args?: InputOf<Shape>) =>
      dispatch((command as (args?: unknown) => Command)(args)),
    [dispatch, command]
  ) as Run<Shape, Executed>;
}

export type CommandRun<Shape extends ArgShape> = {
  run: Run<Shape, Promise<Executed>>;
  // True from the call until the command and its effect are done.
  pending: boolean;
  // The last result: what it printed, or why it failed.
  result: Executed | null;
  error: { code: string; message: string } | null;
};

// Runs a command that has an async effect, and says how it is going. The
// effect's signal is aborted when the component goes away or runs it again.
export function useCommandEffect<Shape extends ArgShape>(
  command: Creator<Shape>
): CommandRun<Shape> {
  const store = useWorkspaceStore();
  const id = useContext(PaneContextId);
  const [status, setStatus] = useState<{
    pending: boolean;
    result: Executed | null;
  }>({ pending: false, result: null });
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);
  const run = useCallback(
    async (args?: InputOf<Shape>) => {
      running.current?.abort();
      const controller = new AbortController();
      running.current = controller;
      setStatus((last) => ({ ...last, pending: true }));
      const pane =
        id === null
          ? undefined
          : allPanes(store.getSnapshot().graph).find((p) => p.id === id);
      const result = await store.run(
        (command as (args?: unknown) => Command)(args),
        {
          source: pane ? 'pane' : 'ui',
          signal: controller.signal,
          ...(pane ? { focus: pane.address } : {}),
        }
      );
      // A newer run, or an unmount, owns the status now.
      if (!controller.signal.aborted) setStatus({ pending: false, result });
      return result;
    },
    [store, id, command]
  ) as Run<Shape, Promise<Executed>>;
  return useMemo(
    () => ({
      run,
      pending: status.pending,
      result: status.result,
      error:
        status.result && status.result.ok === false
          ? status.result.error
          : null,
    }),
    [run, status]
  );
}

// Whether there is something to undo or redo, and the functions that do it.
export function useHistory() {
  const store = useWorkspaceStore();
  const canUndo = useSyncExternalStore(
    store.subscribe,
    store.canUndo,
    store.canUndo
  );
  const canRedo = useSyncExternalStore(
    store.subscribe,
    store.canRedo,
    store.canRedo
  );
  return useMemo(
    () => ({
      canUndo,
      canRedo,
      undo: () => store.dispatch({ name: 'history.undo' }, { source: 'ui' }),
      redo: () => store.dispatch({ name: 'history.redo' }, { source: 'ui' }),
    }),
    [store, canUndo, canRedo]
  );
}

// The commands that ran, newest last, with what each printed.
export function useCommandLog(): readonly LogEntry[] {
  const store = useWorkspaceStore();
  return useSyncExternalStore(store.subscribe, store.log, store.log);
}
