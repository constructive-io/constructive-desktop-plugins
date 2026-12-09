import type { PluginHost } from '@constructive-desktop/plugin-sdk';
import { api, usage } from '@constructive-io/sdk';

export function createUsageClient(host: Pick<PluginHost, 'graphql'>) {
  return usage.createClient({
    adapter: {
      async execute<T>(document: string, variables?: Record<string, unknown>): Promise<usage.QueryResult<T>> {
        const data = await host.graphql<T>('usage', document, variables);
        return { ok: true, data, errors: undefined };
      },
    },
  });
}

export function createPlatformClient(host: Pick<PluginHost, 'graphql'>) {
  return api.createClient({
    adapter: {
      async execute<T>(document: string, variables?: Record<string, unknown>): Promise<api.QueryResult<T>> {
        const data = await host.graphql<T>('api', document, variables);
        return { ok: true, data, errors: undefined };
      },
    },
  });
}
