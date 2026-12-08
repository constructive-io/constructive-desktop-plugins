import type { PluginHost } from '@constructive-desktop/plugin-sdk';
import { auth, storage } from '@constructive-io/sdk';

export function createStorageClient(host: PluginHost) {
  return storage.createClient({
    adapter: {
      async execute<T>(document: string, variables?: Record<string, unknown>): Promise<storage.QueryResult<T>> {
        const data = await host.graphql<T>('storage', document, variables);
        return { ok: true, data, errors: undefined };
      },
    },
  });
}

export function createAuthClient(host: PluginHost) {
  return auth.createClient({
    adapter: {
      async execute<T>(document: string, variables?: Record<string, unknown>): Promise<auth.QueryResult<T>> {
        const data = await host.graphql<T>('auth', document, variables);
        return { ok: true, data, errors: undefined };
      },
    },
  });
}
