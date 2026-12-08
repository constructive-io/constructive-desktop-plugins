import { useEffect, useState } from 'react';

export type Load<T> =
  | { state: 'loading' }
  | { state: 'error'; message: string }
  | { state: 'ready'; value: T };

/**
 * Runs one read per dependency change, and ignores a response that lands after
 * the dependencies moved on. `deps` is compared by value, so a refresh counter
 * or a window change starts a new read.
 */
export function useLoad<T>(read: () => Promise<T>, deps: unknown[]): Load<T> {
  const [load, setLoad] = useState<{ deps: unknown[]; value: Load<T> }>({ deps, value: { state: 'loading' } });
  const current = load.deps.length === deps.length && load.deps.every((dep, index) => dep === deps[index]);
  useEffect(() => {
    let ignore = false;
    read().then(
      (value) => {
        if (!ignore) setLoad({ deps, value: { state: 'ready', value } });
      },
      (error) => {
        const message = error instanceof Error ? error.message : String(error);
        if (!ignore) setLoad({ deps, value: { state: 'error', message } });
      },
    );
    return () => {
      ignore = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return current ? load.value : { state: 'loading' };
}
