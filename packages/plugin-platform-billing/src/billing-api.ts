import type { PluginHost } from '@constructive-desktop/plugin-sdk';
import type {
  BillingCustomerOverviewRecord,
  BillingHealth,
  BillingPaymentsAfterEndRecord,
  BillingProviderState,
  BillingRevenueSummaryRecord,
  BillingRevenueTrendRecord,
  BillingSubscription,
  Plan,
  BillingUsageSyncStatusRecord,
  Ledger,
  PlatformComputeUsageSummary,
  PlatformInferenceUsageSummary,
  PlatformStorageUsageSummary,
  StorageUsageSummary,
} from '@constructive-io/sdk/usage/orm/input-types';
import type { usage } from '@constructive-io/sdk';

import { windowStart } from './billing-model.ts';
import { createUsageClient } from './graphql-adapter.ts';
import { PAGE_SIZE, readAll } from './pagination.ts';

const revenueSelect = {
  planId: true, lifecycle: true, currency: true, customers: true, paying: true, mrrMinor: true,
} as const;
const customerSelect = {
  entityId: true, externalCustomerId: true, planId: true, lifecycle: true, live: true, customerSince: true,
  planStartedAt: true, reviewReason: true, scheduledState: true, scheduledEffectiveAt: true,
} as const;
const planSelect = { id: true, name: true } as const;
const subscriptionSelect = { entityId: true, status: true, cancelAt: true } as const;
const providerStateSelect = { entityId: true, providerStatus: true, pastDueSince: true, graceDeadlineAt: true } as const;
const computeSelect = {
  databaseId: true, taskIdentifier: true, totalCalls: true, failed: true, totalDurationMs: true,
} as const;
const inferenceSelect = { databaseId: true, model: true, requestCount: true, totalTokens: true } as const;
const storageSelect = { databaseId: true, date: true, peakBytes: true } as const;
const ledgerSelect = { meterSlug: true, ledgerClass: true, entryType: true, delta: true } as const;
const trendSelect = { month: true, amountMinor: true, currency: true } as const;
const healthSelect = { id: true, databaseId: true, ready: true, nextStep: true } as const;
const usageSyncSelect = { lastRunAt: true, pending: true, reported: true } as const;
const paymentAfterEndSelect = {
  entityId: true, amountPaid: true, currency: true, paidAt: true, endedAt: true, hostedInvoiceUrl: true,
} as const;

export type Revenue = usage.InferSelectResult<BillingRevenueSummaryRecord, typeof revenueSelect>;
export type Customer = usage.InferSelectResult<BillingCustomerOverviewRecord, typeof customerSelect>;
type PlanRow = usage.InferSelectResult<Plan, typeof planSelect>;
type Subscription = usage.InferSelectResult<BillingSubscription, typeof subscriptionSelect>;
export type ProviderState = usage.InferSelectResult<BillingProviderState, typeof providerStateSelect>;
export type Trend = usage.InferSelectResult<BillingRevenueTrendRecord, typeof trendSelect>;
export type Health = usage.InferSelectResult<BillingHealth, typeof healthSelect>;
export type UsageSync = usage.InferSelectResult<BillingUsageSyncStatusRecord, typeof usageSyncSelect>;
export type PaymentAfterEnd = usage.InferSelectResult<BillingPaymentsAfterEndRecord, typeof paymentAfterEndSelect>;
type Compute = usage.InferSelectResult<PlatformComputeUsageSummary, typeof computeSelect>;
type Inference = usage.InferSelectResult<PlatformInferenceUsageSummary, typeof inferenceSelect>;
type Storage = usage.InferSelectResult<PlatformStorageUsageSummary, typeof storageSelect>;
type DatabaseStorage = usage.InferSelectResult<StorageUsageSummary, typeof storageSelect>;
type LedgerEntry = usage.InferSelectResult<Ledger, typeof ledgerSelect>;

/** Stripe subscription statuses that are over: their cancel_at is history, not a pending end. */
const ENDED_STATUSES = new Set(['canceled', 'incomplete_expired']);

export function createBillingApi(host: Pick<PluginHost, 'graphql'>) {
  const db = createUsageClient(host);

  /** Plan names by plan id, so rows can show "pro" instead of an id. */
  async function planNames() {
    const plans = await readAll<PlanRow>(async (after) => {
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

    /** Monthly MRR history per currency, as the database recorded it. */
    async trend() {
      return readAll<Trend>(async (after) => {
        const { billingRevenueTrend } = await db.billingRevenueTrendRecord
          .findMany({ select: trendSelect, first: PAGE_SIZE, after })
          .unwrap();
        return billingRevenueTrend;
      });
    },

    /** Readiness verdicts for platform billing, one row per database the worker checked. */
    async health() {
      return readAll<Health>(async (after) => {
        const { billingHealths } = await db.billingHealth
          .findMany({ select: healthSelect, first: PAGE_SIZE, after })
          .unwrap();
        return billingHealths;
      });
    },

    /** The last usage report run: what is pending and what reached the provider. */
    async usageSync() {
      const { billingUsageSyncStatus } = await db.query
        .billingUsageSyncStatus({ select: usageSyncSelect })
        .unwrap();
      return billingUsageSyncStatus;
    },

    /** Money the provider took after the plan it billed had ended, for the operator to review. */
    async paymentsAfterEnd() {
      return readAll<PaymentAfterEnd>(async (after) => {
        const { billingPaymentsAfterEnd } = await db.billingPaymentsAfterEndRecord
          .findMany({ select: paymentAfterEndSelect, first: PAGE_SIZE, after })
          .unwrap();
        return billingPaymentsAfterEnd;
      });
    },

    /**
     * Customers with the provider's payment state, which says why an account is in grace, and the date a
     * live subscription is set to end (billingCustomerOverview has no column for a pending cancellation).
     */
    async customers() {
      const [customers, states, subscriptions, plans] = await Promise.all([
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
        readAll<Subscription>(async (after) => {
          const { billingSubscriptions } = await db.billingSubscription
            .findMany({ select: subscriptionSelect, where: { cancelAt: { isNull: false } }, first: PAGE_SIZE, after })
            .unwrap();
          return billingSubscriptions;
        }),
        planNames(),
      ]);
      const stateByEntity = new Map(states.rows.map((state) => [state.entityId, state]));
      const cancelByEntity = new Map<string, string>();
      for (const subscription of subscriptions.rows) {
        if (!subscription.cancelAt || ENDED_STATUSES.has(subscription.status ?? '')) continue;
        const known = cancelByEntity.get(subscription.entityId);
        if (!known || subscription.cancelAt < known) cancelByEntity.set(subscription.entityId, subscription.cancelAt);
      }
      return {
        rows: customers.rows.map((customer) => ({
          ...customer,
          payment: stateByEntity.get(customer.entityId),
          cancelAt: cancelByEntity.get(customer.entityId) ?? null,
          planName: customer.planId ? plans.names.get(customer.planId) : undefined,
        })),
        complete: customers.complete && states.complete && subscriptions.complete && plans.complete,
      };
    },

    /** Platform usage rollups for the last `days` days, across every database the caller may see. */
    async usage(days: number) {
      const where = { date: { greaterThanOrEqualTo: windowStart(days) } };
      // Compute and inference calls are written to the platform log as well as the tenant's, so the
      // platform rollups hold every database. Storage is snapshotted at the files' own scope only: a
      // tenant database's bytes are in the per-database rollup, never in the platform one. Static
      // egress is charged on the transfer_mb meter, so it is read from the ledger.
      const [compute, inference, storage, databaseStorage, transfer] = await Promise.all([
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
        readAll<DatabaseStorage>(async (after) => {
          const { storageUsageSummaries } = await db.storageUsageSummary
            .findMany({ select: storageSelect, where, first: PAGE_SIZE, after })
            .unwrap();
          return storageUsageSummaries;
        }),
        readAll<LedgerEntry>(async (after) => {
          const { ledgers } = await db.ledger
            .findMany({
              select: ledgerSelect,
              where: { meterSlug: { equalTo: 'transfer_mb' }, createdAt: { greaterThanOrEqualTo: windowStart(days) } },
              first: PAGE_SIZE,
              after,
            })
            .unwrap();
          return ledgers;
        }),
      ]);
      return {
        rows: {
          compute: compute.rows,
          inference: inference.rows,
          storage: [...storage.rows, ...databaseStorage.rows],
        },
        transfer: transfer.rows,
        complete: compute.complete && inference.complete && storage.complete && databaseStorage.complete && transfer.complete,
      };
    },
  };
}
