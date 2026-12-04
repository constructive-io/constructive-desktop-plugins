import type { PluginHost } from '@constructive-desktop/plugin-sdk';
import type {
  BillingCustomerOverviewRecord, BillingProviderState, BillingRevenueSummaryRecord, Plan, PlatformComputeUsageSummary,
  PlatformInferenceUsageSummary, PlatformStorageUsageSummary, PlatformTransferUsageSummary,
} from '@constructive-io/sdk/usage/orm/input-types';
import type { usage } from '@constructive-io/sdk';

import { windowStart } from './billing-model.ts';
import { createUsageClient } from './graphql-adapter.ts';

const revenueSelect = {
  planId: true, lifecycle: true, currency: true, customers: true, paying: true, mrrMinor: true,
} as const;
const customerSelect = {
  entityId: true, planId: true, lifecycle: true, live: true, customerSince: true,
  planStartedAt: true, reviewReason: true, scheduledState: true, scheduledEffectiveAt: true,
} as const;
const providerStateSelect = { entityId: true, providerStatus: true, pastDueSince: true, graceDeadlineAt: true } as const;
const planSelect = { id: true, name: true } as const;
const computeSelect = { databaseId: true, totalCalls: true, failed: true, totalDurationMs: true } as const;
const inferenceSelect = { databaseId: true, requestCount: true, totalTokens: true } as const;
const storageSelect = { databaseId: true, date: true, bytesUploaded: true, bytesDownloaded: true, peakBytes: true } as const;
const transferSelect = { databaseId: true, totalRequests: true, totalBytes: true } as const;

export type Revenue = usage.InferSelectResult<BillingRevenueSummaryRecord, typeof revenueSelect>;
export type Customer = usage.InferSelectResult<BillingCustomerOverviewRecord, typeof customerSelect>;
export type ProviderState = usage.InferSelectResult<BillingProviderState, typeof providerStateSelect>;
type PlanName = usage.InferSelectResult<Plan, typeof planSelect>;
type Compute = usage.InferSelectResult<PlatformComputeUsageSummary, typeof computeSelect>;
type Inference = usage.InferSelectResult<PlatformInferenceUsageSummary, typeof inferenceSelect>;
type Storage = usage.InferSelectResult<PlatformStorageUsageSummary, typeof storageSelect>;
type Transfer = usage.InferSelectResult<PlatformTransferUsageSummary, typeof transferSelect>;

export const PAGE_SIZE = 500;
export const MAX_PAGES = 20;

type Page<T> = {
  nodes?: (T | null)[] | null;
  pageInfo?: { hasNextPage?: boolean | null; endCursor?: string | null } | null;
};

/**
 * Reads a connection to its end. `complete` is false when the page budget ran
 * out first, so the screen can say its totals are partial instead of showing
 * them as whole.
 */
export async function readAll<T>(
  page: (after: string | undefined) => Promise<Page<T> | null | undefined>,
  maxPages = MAX_PAGES,
): Promise<{ rows: T[]; complete: boolean }> {
  const rows: T[] = [];
  let after: string | undefined;
  for (let read = 0; read < maxPages; read += 1) {
    const connection = await page(after);
    for (const row of connection?.nodes ?? []) if (row != null) rows.push(row);
    const next = connection?.pageInfo?.hasNextPage ? connection.pageInfo.endCursor : null;
    if (!next) return { rows, complete: true };
    after = next;
  }
  return { rows, complete: false };
}

export function createBillingApi(host: PluginHost) {
  const db = createUsageClient(host);

  /** Plan names by plan id, so rows can show "pro" instead of an id. */
  async function planNames() {
    const plans = await readAll<PlanName>(async (after) => {
      const { plans } = await db.plan.findMany({ select: planSelect, first: PAGE_SIZE, after }).unwrap();
      return plans;
    });
    return { names: new Map(plans.rows.map((plan) => [plan.id, plan.name])), complete: plans.complete };
  }

  return {
    /** Customers, paying customers and MRR per plan, computed by the database. */
    async revenue() {
      const [revenue, plans] = await Promise.all([
        readAll<Revenue>(async (after) => {
          const { billingRevenueSummary } = await db.billingRevenueSummaryRecord
            .findMany({ select: revenueSelect, first: PAGE_SIZE, after })
            .unwrap();
          return billingRevenueSummary;
        }),
        planNames(),
      ]);
      return {
        rows: revenue.rows.map((row) => ({ ...row, planName: row.planId ? plans.names.get(row.planId) : undefined })),
        complete: revenue.complete && plans.complete,
      };
    },

    /** Customers with the provider's payment state, which says why an account is in grace. */
    async customers() {
      const [customers, states, plans] = await Promise.all([
        readAll<Customer>(async (after) => {
          const { billingCustomerOverview } = await db.billingCustomerOverviewRecord
            .findMany({ select: customerSelect, first: PAGE_SIZE, after })
            .unwrap();
          return billingCustomerOverview;
        }),
        readAll<ProviderState>(async (after) => {
          const { billingProviderStates } = await db.billingProviderState
            .findMany({ select: providerStateSelect, first: PAGE_SIZE, after })
            .unwrap();
          return billingProviderStates;
        }),
        planNames(),
      ]);
      const stateByEntity = new Map(states.rows.map((state) => [state.entityId, state]));
      return {
        rows: customers.rows.map((customer) => ({
          ...customer,
          payment: stateByEntity.get(customer.entityId),
          planName: customer.planId ? plans.names.get(customer.planId) : undefined,
        })),
        complete: customers.complete && states.complete && plans.complete,
      };
    },

    /** Platform usage rollups for the last `days` days, across every database the caller may see. */
    async usage(days: number) {
      const where = { date: { greaterThanOrEqualTo: windowStart(days) } };
      const [compute, inference, storage, transfer] = await Promise.all([
        readAll<Compute>(async (after) => {
          const { platformComputeUsageSummaries } = await db.platformComputeUsageSummary
            .findMany({ select: computeSelect, where, first: PAGE_SIZE, after })
            .unwrap();
          return platformComputeUsageSummaries;
        }),
        readAll<Inference>(async (after) => {
          const { platformInferenceUsageSummaries } = await db.platformInferenceUsageSummary
            .findMany({ select: inferenceSelect, where, first: PAGE_SIZE, after })
            .unwrap();
          return platformInferenceUsageSummaries;
        }),
        readAll<Storage>(async (after) => {
          const { platformStorageUsageSummaries } = await db.platformStorageUsageSummary
            .findMany({ select: storageSelect, where, first: PAGE_SIZE, after })
            .unwrap();
          return platformStorageUsageSummaries;
        }),
        readAll<Transfer>(async (after) => {
          const { platformTransferUsageSummaries } = await db.platformTransferUsageSummary
            .findMany({ select: transferSelect, where, first: PAGE_SIZE, after })
            .unwrap();
          return platformTransferUsageSummaries;
        }),
      ]);
      return {
        rows: { compute: compute.rows, inference: inference.rows, storage: storage.rows, transfer: transfer.rows },
        complete: compute.complete && inference.complete && storage.complete && transfer.complete,
      };
    },
  };
}
