# Platform billing

A Constructive Desktop plugin that adds a **Platform billing** frame for platform
operators, read-only:

- **Overview**: MRR per currency and paid invoices per month, customers and paying customers, lifecycle mix, and a needs-attention list: customers past due, in grace or suspended; customers needing review, by reason; subscriptions set to end at period end; payments taken after a plan ended; suspended databases; billing checks that are not ready; and usage reports the provider has not received yet. Also compute calls and storage held in the window, the busiest databases, and each database's billing check. A needs-attention row that a tab can show opens that tab.
- **Revenue**: customers, paying customers and MRR per plan, with plan names (`billingRevenueSummary` and the `plan` catalog), plus paid invoices per month (`billingRevenueTrend`).
- **Customers**: each platform customer's provider id, plan, lifecycle, payment state, scheduled change or pending cancellation (`billingSubscription.cancelAt`) and review reason, with search and a lifecycle filter. Customers who need action (payment trouble, review, a pending change) are listed first.
- **Usage**: compute, inference and storage per database for the last 7, 30 or 90 days, with totals and the busiest tasks and models, plus static-site transfer as a platform total.

It shows the platform's own billing: what each tenant uses and pays the
platform. It never reads the billing a tenant runs for its own app's customers.

## Where each number comes from

- Compute and inference: the platform daily rollups. Both are written to the platform log as well as the tenant's, so the platform tier holds every database.
- Storage: the platform rollup **and** the per-database rollup. A tenant database's files are snapshotted at their own scope only, so the platform tier alone reports every tenant's storage as zero. Storage is bytes held (a level), not bytes moved; uploads and downloads are not metered by design (`docs/architecture/metering-and-billing.md`, "What is not metered").
- Transfer: the `transfer_mb` ledger, `increment` entries only (credit coverage is booked on the same meter as negative `credits_consumed` rows). Static egress is charged there in whole MiB per payer; the ledger names the payer, not a database, so transfer is shown as a total.
- Rollups run once a day for the previous day, so today's usage appears tomorrow.
- Suspended databases: `listSuspendedDatabases`, which covers every tenant. The `api` database directory is read under the operator's own login and holds only databases they can see, so tenant rows on the usage views show a shortened id instead of a name.

All data comes through generated `@constructive-io/sdk` clients for the `usage`
and `api` services (`src/graphql-adapter.ts`); there are no hand-written GraphQL
documents or response types. The backend applies the signed-in account's
permissions, so an account without billing access sees "Billing is unavailable"
and can retry.

Desktop bundles one copy of `@constructive-io/sdk` for every plugin, so the
Desktop build must carry an SDK with the models this plugin reads (1.24.0 or
later for the plan catalog).
