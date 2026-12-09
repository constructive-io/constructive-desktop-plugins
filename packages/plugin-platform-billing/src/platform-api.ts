import type { PluginHost } from '@constructive-desktop/plugin-sdk';
import type { Database, ListSuspendedDatabasesRecord } from '@constructive-io/sdk/api/orm/input-types';
import type { api } from '@constructive-io/sdk';

import { createPlatformClient } from './graphql-adapter.ts';
import { PAGE_SIZE, readAll } from './pagination.ts';

const databaseSelect = {
  id: true,
  name: true,
  label: true,
  suspendedAt: true,
  suspendedReason: true,
} as const;

export type PlatformDatabase = api.InferSelectResult<Database, typeof databaseSelect>;

const suspendedSelect = { id: true, name: true, suspendedAt: true, suspendedReason: true } as const;

export type SuspendedDatabase = api.InferSelectResult<ListSuspendedDatabasesRecord, typeof suspendedSelect>;

/** Platform-owned database directory: names for usage rows, and the suspension list. */
export function createPlatformApi(host: Pick<PluginHost, 'graphql'>) {
  const db = createPlatformClient(host);

  return {
    async databases() {
      return readAll<PlatformDatabase>(async (after) => {
        const { databases } = await db.database
          .findMany({ select: databaseSelect, first: PAGE_SIZE, after })
          .unwrap();
        return databases;
      });
    },

    /**
     * Every suspended database on the platform. The directory above is read under the operator's own
     * login and holds no tenant database; this reader is gated on managing database standing instead.
     */
    async suspended() {
      return readAll<SuspendedDatabase>(async (after) => {
        const { listSuspendedDatabases } = await db.listSuspendedDatabasesRecord
          .findMany({ select: suspendedSelect, first: PAGE_SIZE, after })
          .unwrap();
        return listSuspendedDatabases;
      });
    },
  };
}
