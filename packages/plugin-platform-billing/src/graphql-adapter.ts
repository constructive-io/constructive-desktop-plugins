import type { PluginHost } from '@constructive-desktop/plugin-sdk';
import { usage } from '@constructive-io/sdk';

export function createUsageClient(host: PluginHost) {
  return usage.createClient({
    adapter: {
      async execute<T>(document: string, variables?: Record<string, unknown>): Promise<usage.QueryResult<T>> {
        const data = await host.graphql<T>('usage', document, variables);
        return { ok: true, data, errors: undefined };
      },
    },
  });
}
