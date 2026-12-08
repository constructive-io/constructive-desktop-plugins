# Storage Plugin Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Desktop "Storage" plugin that lists and creates buckets, uploads a file and shows how it settled, and lists files with copyable `file_id` / `bucket_id` / `key`.

**Architecture:** Desktop's plugin host gains a `storage` GraphQL service and an `upload` method that reuses the Sheets main-process PUT (`backendPut`); upload URLs a plugin mutation receives are recorded in the transport's `IssuedUploads`. A new `packages/plugin-storage` talks to the backend only through the generated `@constructive-io/sdk` behind one approved adapter.

**Tech Stack:** TypeScript, React 19, Electron, `@constructive-io/sdk@1.24.0` (`storage`, `auth` ORMs), `@constructive-io/ui`, `node:test`.

**Spec:** `docs/superpowers/specs/2026-12-08-storage-plugin-design.md` (this repo).

## Global Constraints

- Nothing is pushed and no PR is opened until the user asks.
- constructive-desktop work is on branch `feat/plugin-host-storage` cut from `origin/main`; plugins work is on `feat/storage-plugin`.
- No renderer `fetch` to S3, no CORS `allowed_origins` change, no API key in the renderer.
- No upload to a URL the backend did not issue in answer to the plugin's own mutation.
- Plugins repo: no handwritten GraphQL; `host.graphql` is called only from files in `approvedAdapters` (`scripts/check-graphql.mjs`).
- constructive-desktop: `pnpm typecheck && pnpm lint && pnpm test` pass at the root before done.
- Plugins repo: `pnpm typecheck && pnpm test` pass at the root before done.

## Review Focus

1. A bucket key that already exists in the database: the API error is shown, nothing is half-created. (Task 4 test `createBucket surfaces the API error`.)
2. The same file uploaded twice: `deduplicated: true`, no PUT, the existing file is shown. (Task 4 test `a deduplicated upload sends no PUT`.)
3. A file that never settles (stays `REQUESTED`): the wait ends with an error naming the file, not an endless spinner. (Task 4 test `waitForSettled times out with the file id`.)
4. A database ID that is not a UUID typed by hand: refused before any request. (Task 4 test `isUuid`.)
5. A URL a plugin invents, or one from a `query` answer: main refuses the PUT. (Task 2 tests.)

---

### Task 1: `storage` plugin GraphQL service (constructive-desktop)

**Files:**
- Modify: `packages/plugin-sdk/src/index.ts:6`
- Create: `apps/desktop/src/main/ipc/plugin-services.ts`
- Modify: `apps/desktop/src/main/ipc/plugins.ts:9-17` (use the new module)
- Test: `apps/desktop/src/main/ipc/__tests__/plugin-services.test.ts`

**Interfaces:**
- Produces: `GraphqlService = 'api' | 'auth' | 'modules' | 'agent' | 'compute' | 'usage' | 'storage'`; `export const SERVICE_ENDPOINT: Record<GraphqlService, (config: BackendConfig) => string>` in `plugin-services.ts` (moved out of `plugins.ts` so it imports no `electron`).

- [ ] **Step 1: Write the failing test** `plugin-services.test.ts`:
  - `storage is the API endpoint's storage sibling`: `SERVICE_ENDPOINT.storage({ apiEndpoint: 'http://api.localhost/graphql', … })` equals `'http://storage.localhost/graphql'`, and for `https://api.launchql.dev/graphql` equals `'https://storage.launchql.dev/graphql'`.
  - `usage is unchanged`: `'http://usage.localhost/graphql'` for the same local config.
- [ ] **Step 2: Run** `pnpm --filter constructive-desktop exec node --experimental-strip-types --import ./scripts/test-alias.mjs --test src/main/ipc/__tests__/plugin-services.test.ts` — expect FAIL (module missing).
- [ ] **Step 3: Implement** `plugin-services.ts` with the existing map plus `storage: (config) => deriveSubdomainEndpoint(config.apiEndpoint, 'storage')`; `plugins.ts` imports it; add `'storage'` to `GraphqlService`.
- [ ] **Step 4: Run** the test — expect PASS; run `pnpm typecheck` at the root — expect PASS.
- [ ] **Step 5: Commit** `feat(plugins): plugins can call the storage service`.

### Task 2: upload URLs from plugin mutations become PUT-able (constructive-desktop)

**Files:**
- Modify: `apps/desktop/src/main/backend-transport/transport.ts` (public method)
- Modify: `apps/desktop/src/main/ipc/backend.ts` (export a function)
- Modify: `apps/desktop/src/main/ipc/plugins.ts:60` (read the body as text, record, then parse)
- Test: `apps/desktop/src/main/backend-transport/__tests__/transport.test.ts` (new cases in `describe('BackendTransport upload PUT')`)

**Interfaces:**
- Produces: `BackendTransport.recordIssuedUploads(requestBody: string, responseBody: string): void` (delegates to `this.issued.recordFrom`); `export function recordIssuedUploads(requestBody: string, responseBody: string): void` in `ipc/backend.ts` using the module's `transport`.
- `plugins.ts` calls it with `JSON.stringify({ query, variables })` and the response text, after a 2xx answer, before parsing.

- [ ] **Step 1: Write the failing tests** in `transport.test.ts`:
  - `allows a PUT to a URL recorded from a plugin's mutation answer`: `transport.recordIssuedUploads(JSON.stringify({ query: 'mutation UploadFile($input: UploadFileInput!) { uploadFile(input: $input) { uploadUrl } }' }), JSON.stringify({ data: { uploadFile: { uploadUrl: putUrl() } } }))`, then `upload(transport, bytes(10))` resolves `ok: true` and the server saw one `PUT`.
  - `refuses a URL recorded from a query answer`: same with `query: '{ files { nodes { uploadUrl } } }'` → `reasonOf(result) === 'refused'`, `seen.length === 0`.
- [ ] **Step 2: Run** `pnpm --filter constructive-desktop exec node --experimental-strip-types --import ./scripts/test-alias.mjs --test src/main/backend-transport/__tests__/transport.test.ts` — expect FAIL (`recordIssuedUploads is not a function`).
- [ ] **Step 3: Implement** the method, the `ipc/backend.ts` export, and the `plugins.ts` change (`const text = await response.text()`; record; `JSON.parse` in a try that yields `null`, keeping today's error messages).
- [ ] **Step 4: Run** the test file — expect PASS (all existing cases still pass).
- [ ] **Step 5: Commit** `feat(plugins): a plugin's own upload mutation issues its PUT URL`.

### Task 3: `PluginHost.upload` (constructive-desktop)

**Files:**
- Modify: `packages/plugin-sdk/src/index.ts` (`PluginHost`)
- Modify: `apps/desktop/src/plugins/plugin-panel.tsx:52-62` (host object)

**Interfaces:**
- Produces: `PluginHost.upload(url: string, file: Blob, options: { headers: Record<string, string>; onProgress?(progress: { loaded: number; total: number; percentage: number }): void; signal?: AbortSignal }): Promise<{ status: number; statusText: string; body: string }>`.
- The panel passes `backendPut` from `@/lib/backend-transport` straight through.

- [ ] **Step 1: Add the type and wire** `upload: (url, file, options) => backendPut(url, file, options)` into the `useMemo` host.
- [ ] **Step 2: Run** `pnpm typecheck && pnpm lint && pnpm test` at the constructive-desktop root — expect PASS.
- [ ] **Step 3: Commit** `feat(plugin-sdk): plugins upload through the host`.

### Task 4: storage API and model (plugins repo)

**Files:**
- Create: `packages/plugin-storage/package.json`, `tsconfig.json` (copy `plugin-platform-billing`'s; dependency `@constructive-io/sdk: 1.24.0`)
- Create: `packages/plugin-storage/src/graphql-adapter.ts` — `createStorageClient(host)`, `createAuthClient(host)`, same shape as billing's adapter, services `'storage'` and `'auth'`
- Modify: `scripts/check-graphql.mjs` — add `'plugin-storage/src/graphql-adapter.ts'` to `approvedAdapters`
- Create: `packages/plugin-storage/src/storage-model.ts`
- Create: `packages/plugin-storage/src/storage-api.ts`
- Test: `packages/plugin-storage/src/__tests__/storage-model.test.ts`, `storage-api.test.ts`

**Interfaces (Produces):**
- `storage-model.ts`:
  - `isUuid(value: string): boolean`
  - `sha256Hex(file: Blob): Promise<string>` (`crypto.subtle.digest('SHA-256', …)`, lowercase hex)
  - `settled(status: FileStatus): boolean` — true for `UPLOADED`, `PROCESSED`, `REJECTED`
- `storage-api.ts`: `createStorageApi(host: PluginHost, options?: { pollMs?: number; timeoutMs?: number })` returning
  - `currentUserId(): Promise<string>` — `auth` `currentUser { id }`
  - `listBuckets(databaseId: string): Promise<Bucket[]>` — `id, key, type, isPublic, physicalName, createdAt`, newest first
  - `createBucket(input: { databaseId: string; key: string; isPublic: boolean }): Promise<Bucket>` — `createBucket` (type `PRIVATE`/`PUBLIC`, `actorId` from `currentUserId`), then `provisionBucket({ bucketKey })`, returns the bucket with `physicalName`
  - `listFiles(bucketId: string): Promise<StoredFile[]>` — `id, bucketId, key, filename, mimeType, size, status, rejectionReason, createdAt`, newest first
  - `upload(input: { databaseId: string; bucketKey: string; file: File; onProgress?: … }): Promise<StoredFile>` — `uploadFile` with `contentHash: await sha256Hex(file)`, `contentType: file.type || 'application/octet-stream'`, `size`, `filename`; if `deduplicated` return the existing file; else `host.upload(uploadUrl, file, { headers: uploadHeaders, onProgress })`, a non-2xx status throws with the store's body; then `waitForSettled(fileId)`
  - `waitForSettled(fileId: string): Promise<StoredFile>` — polls `file` every `pollMs` (default 1000) until `settled`, else throws `File <id> did not finish uploading in <s> s` after `timeoutMs` (default 60000)

- [ ] **Step 1: Write the failing tests** (fake host recording `{ service, document, variables }` and `upload` calls, like billing's `billing-api.test.ts`):
  - `isUuid` accepts `028752cb-510b-1438-2f39-64534bd1cbd7`, rejects `''`, `storage1346`, a UUID with trailing space.
  - `sha256Hex(new Blob(['abc']))` is `ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad`.
  - `every request goes to storage or auth, and every mutation document starts with mutation`.
  - `upload sends the issued URL and headers unchanged`: fake `uploadFile` answers `{ uploadUrl: 'http://s3.localhost/b/k?sig', uploadHeaders: { 'Content-Type': 'application/pdf', 'x-amz-checksum-sha256': 'x', 'x-amz-meta-upload-id': 'f1' }, fileId: 'f1', key: 'k', deduplicated: false }`; assert `host.upload` got exactly that URL and headers, then the result is the file the poll returned as `UPLOADED`.
  - `a deduplicated upload sends no PUT`: `deduplicated: true`, `uploadUrl: null` → no `host.upload` call.
  - `a refused PUT throws the store's answer`: `host.upload` resolves `{ status: 403, body: 'SignatureDoesNotMatch' }` → rejects with a message containing `403` and `SignatureDoesNotMatch`.
  - `waitForSettled returns a rejected file with its reason`.
  - `waitForSettled times out with the file id` (`pollMs: 1, timeoutMs: 5`).
  - `createBucket surfaces the API error` and does not call `provisionBucket` after it.
- [ ] **Step 2: Run** `pnpm --filter @constructive-desktop/plugin-storage test` — expect FAIL (modules missing).
- [ ] **Step 3: Implement** `graphql-adapter.ts`, `storage-model.ts`, `storage-api.ts` with the SDK ORM (`db.bucket.findMany`, `db.file.findMany`/`findOne`, `db.mutation.uploadFile`, `db.mutation.provisionBucket`, `db.bucket.create`, auth `query.currentUser`), `.unwrap()` like billing.
- [ ] **Step 4: Run** the package tests and `pnpm run check:graphql` at the repo root — expect PASS.
- [ ] **Step 5: Commit** `feat(storage): storage API for buckets, uploads and files`.

### Task 5: Storage screen (plugins repo)

**Files:**
- Create: `packages/plugin-storage/src/index.ts` — `defineDesktopPlugin({ id: 'storage', title: 'Storage', icon: HardDrive (lucide), description: 'Buckets and files of a database.', Screen: lazy(() => import('./storage-screen')) })`
- Create: `packages/plugin-storage/src/storage-screen.tsx`
- Create: `packages/plugin-storage/README.md` (what it does, the host features it needs, the non-goal about flows reading by reference)

**Interfaces:**
- Consumes: Task 4's `createStorageApi`, `isUuid`; `host.project?.databaseId`.

- [ ] **Step 1: Build the screen** with `@constructive-io/ui` like billing/flows: database row (project's `databaseId`, else an input validated by `isUuid`, kept in component state); bucket list with "New bucket" (key + private/public) ; selecting a bucket shows its files (status badge, `rejectionReason` when rejected, MIME, size, created) with copy buttons for `id`, `bucketId`, `key`; "Upload" opens a file picker, shows progress, then the settled row. Every API error is shown in a `PluginErrorState`/inline error, never swallowed.
- [ ] **Step 2: Run** `pnpm typecheck && pnpm test` at the plugins repo root — expect PASS.
- [ ] **Step 3: Commit** `feat(storage): Storage screen`.

### Task 6: Run it in Desktop and verify on the local stack

**Files (local only, not committed):**
- Copy `packages/plugin-storage` (without `node_modules`) to `constructive-desktop/node_modules/@constructive-desktop/plugin-storage`.
- Edit `constructive-desktop/apps/desktop/src/plugins/installed.ts`: import `storagePlugin` and add `storage: storagePlugin`.

- [ ] **Step 1:** Stop the running dev instance (`node scripts/dev-app.mjs stop` in `apps/desktop`), copy the package, edit `installed.ts`, `node scripts/dev-app.mjs start`, sign in (password piped to `agent-browser batch`).
- [ ] **Step 2:** Open a tool → Storage. With database `028752cb-510b-1438-2f39-64534bd1cbd7`, create private bucket `storage-plugin-check`; expect it listed with a physical name, and a row in `constructive_storage_public.buckets`.
- [ ] **Step 3:** Upload `/tmp/fbp-pilot.pdf`; expect status `UPLOADED`, and the DB row's `content_hash` = `d63c28dd…aece`.
- [ ] **Step 4:** Upload it again; expect the existing file, no second row.
- [ ] **Step 5:** Create bucket `storage-plugin-pdf-only` via GraphQL with `allowedMimeTypes: ["application/pdf"]`, upload a `.txt` through the plugin; expect `REJECTED` with its reason shown. (If the backend refuses at `uploadFile` instead, record what it returns.)
- [ ] **Step 6:** Copy the `file_id` / `bucket_id` / `key` and compare with `constructive_storage_public.files`.
- [ ] **Step 7:** Report each step with its evidence (DB row, screenshot path), and what was not done.
