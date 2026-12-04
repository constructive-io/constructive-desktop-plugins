# Platform billing

A Constructive Desktop plugin that adds a **Platform billing** frame for platform
operators:

- **Revenue**: customers, paying customers and MRR per plan (`billingRevenueSummary`, totalled by the database).
- **Customers**: each platform customer's plan, lifecycle, scheduled change and review reason (`billingCustomerOverview`).
- **Usage**: compute, inference, storage and transfer per database for the last 7, 30 or 90 days, from the platform's daily usage rollups.

It shows the platform's own billing: what each tenant uses and pays the
platform. It never reads the billing a tenant runs for its own app's customers.

All data comes through the generated `@constructive-io/sdk` `usage` client
(`src/graphql-adapter.ts`); there are no hand-written GraphQL documents or
response types. The backend applies the signed-in account's permissions, so an
account without billing access sees the error the API returns.

Requires a Desktop build whose plugin host routes the `usage` service.
