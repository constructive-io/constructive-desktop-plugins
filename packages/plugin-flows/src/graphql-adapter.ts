import type { PluginHost } from '@constructive-desktop/plugin-sdk';
import { compute } from '@constructive-io/sdk';

export function createComputeClient(host: Pick<PluginHost, 'graphql'>) {
  return compute.createClient({
    adapter: {
      async execute<T>(document: string, variables?: Record<string, unknown>): Promise<compute.QueryResult<T>> {
        const data = await host.graphql<T>('compute', document, variables);
        return { ok: true, data, errors: undefined };
      },
    },
  });
}
