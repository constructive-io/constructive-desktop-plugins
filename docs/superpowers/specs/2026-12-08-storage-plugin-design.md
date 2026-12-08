# Storage plugin for Constructive Desktop — design

Date: 2026-12-08. Status: draft for review.

## Why

There is no UI anywhere to create a bucket or upload a file. A search of the
dashboard, Desktop, every Desktop plugin and `constructive-db/ui/core` for
`createBucket` / `provisionBucket` / `uploadFile` finds only test fixtures.
For the FBP PDF pilot on 2026-12-08 the bucket and the PDF were created by
hand with curl against `storage.localhost/graphql`. In the 2026-12-08 huddle
Dan asked for "a desktop plugin for files and buckets", next to the Flows
plugin, so that flow experiments have a place to put their inputs.

## Goals

- A Desktop plugin, `plugin-storage`, that lets a signed-in user:
  1. list the buckets of one database and create one (private or public),
     provisioning it in the same step;
  2. upload a file from disk into a bucket and see whether it ended
     `uploaded` or `rejected` (with `rejection_reason`);
  3. list a bucket's files with status, MIME type, size and time;
  4. copy a file's `file_id`, `bucket_id` and `key`, the values a flow node
     (`document:parse`, `document:extract_file_text`) is given.
- Uploads go through Desktop's existing main-process upload path, never a
  renderer `fetch` to S3.

## Non-goals

- Making a flow read a stored file by reference. `document:parse` with
  `file_id` is the extraction lane and writes back through
  `<files>_write_extraction`, which only a ProcessExtraction files table has
  (`constructive-db/docs/architecture/file-upload-and-processing.md:570`). That
  gap is constructive-planning#2628, not this plugin.
- Downloads, deletes, renames, versions, path shares, entity-scoped storage
  (data rooms, orgs). Later versions.
- Platform-scope buckets (`platformBuckets`).

## Anti-goals

- No new way for the renderer to reach S3 or the backend: no CORS
  `allowed_origins` change, no presigned URL handed to a renderer `fetch`, no
  API key in the renderer.
- No upload to a URL the backend did not issue in answer to the user's own
  mutation.

## What exists today (verified 2026-12-08)

- Plugins are `defineDesktopPlugin({ id, title, icon, Screen })`; a screen
  gets `host.graphql(service, query, variables)` and `host.project`
  (`constructive-desktop/packages/plugin-sdk/src/index.ts`).
- `GraphqlService` is `'api' | 'auth' | 'modules' | 'agent' | 'compute' |
  'usage'` (`plugin-sdk/src/index.ts:6`); main maps each to an endpoint and
  adds the bearer token (`apps/desktop/src/main/ipc/plugins.ts:9-17`).
  `usage` is derived as the sibling of the API endpoint.
- The local storage API is `http://storage.localhost/graphql` (the API
  endpoint's `storage` sibling). It has `buckets`, `files`, `createBucket`,
  `provisionBucket`, `uploadFile`. `BucketInput` requires `key`, `databaseId`,
  `actorId`; `uploadFile` takes `bucketKey`, `databaseId`, `contentHash`
  (sha256 hex), `contentType`, `size`, `filename` and returns `uploadUrl`,
  `uploadHeaders`, `fileId`, `key`, `deduplicated`.
- A browser PUT to the bucket is refused by CORS: a preflight from
  `http://localhost:5173` gets 200 without `Access-Control-Allow-Origin`, and
  the database's storage module has `allowed_origins = {}`.
- Desktop already uploads without CORS for Sheets: the renderer calls
  `window.constructive.backend.put/putChunk` (`apps/desktop/src/lib/backend-transport.ts`),
  main streams the PUT (`main/backend-transport/put-stream.ts`) and refuses any
  URL not recorded by `IssuedUploads.recordFrom` from a backend answer to one
  of the window's mutations (`main/backend-transport/guard.ts:143-178`,
  `transport.ts:85`). Plugin GraphQL goes through `plugins:graphql`, not that
  transport, so an upload URL a plugin receives is not recorded today.
- `@constructive-io/sdk@1.24.0` (the version billing uses and Desktop has)
  has a `storage` ORM with `bucket` and `file` models and the
  `provisionBucket` / `uploadFile` mutations, and an `auth` ORM with
  `currentUser`. Its documents are printed from an AST, so a mutation starts
  with `mutation`.
- The plugins repo forbids handwritten GraphQL: `scripts/check-graphql.mjs`
  fails on any document literal and on any `graphql(` call outside the files
  listed in its `approvedAdapters`.
- After the PUT the platform confirms the upload asynchronously
  (`storage:confirm_upload`): the row moves `requested → uploaded` or
  `rejected` within seconds (observed: `uploaded` about 8 s after the PUT).

## Approaches

- **A (chosen by the user).** Plugin plus a small host extension in
  constructive-desktop: add `storage` to the plugin GraphQL services and an
  `upload` method on `PluginHost` that reuses the Sheets main-process upload.
  Two repos change and Desktop bumps its plugin pin. Keeps the existing
  security design and works in the packaged app.
- B. Plugin only, renderer PUTs to S3 after setting each storage module's
  `allowed_origins`. Rejected: per-database config change, packaged-app
  origin unknown, and it reverses Desktop's choice to send uploads from main.
- C. Build it into Desktop itself. Rejected: Dan asked for a plugin.

## Design

### constructive-desktop (host)

1. `packages/plugin-sdk/src/index.ts`
   - `GraphqlService` gains `'storage'`.
   - `PluginHost` gains
     `upload(url: string, file: Blob, options: { headers: Record<string, string>; onProgress?(progress: { loaded: number; total: number; percentage: number }): void; signal?: AbortSignal }): Promise<{ status: number; statusText: string; body: string }>`,
     the same shape as Desktop's `backendPut` so the host passes it through.
2. `apps/desktop/src/main/ipc/plugins.ts`
   - `SERVICE_ENDPOINT.storage = (config) => deriveSubdomainEndpoint(config.apiEndpoint, 'storage')`,
     the same derivation as `usage`.
   - After a successful `plugins:graphql` answer, hand `(requestBody, responseBody)`
     to the backend transport's `IssuedUploads`, so an `uploadUrl` from the
     plugin's own `uploadFile` mutation becomes PUT-able. The transport
     instance lives in `main/ipc/backend.ts`; expose one function from there
     (e.g. `recordIssuedUploads(requestBody, responseBody)`) rather than a
     second `IssuedUploads`.
3. `apps/desktop/src/plugins/plugin-panel.tsx`
   - `host.upload` calls the existing `backendPut(url, file, { headers, onProgress, signal })`
     from `@/lib/backend-transport`. No new IPC channel.
4. Tests beside the existing ones: the storage endpoint mapping, and that a
   URL from a plugin mutation answer is allowed while a URL the plugin
   invents is refused.

### constructive-desktop-plugins (`packages/plugin-storage`)

- Same package shape as `plugin-platform-billing` (private, `main: ./src/index.ts`,
  `node --test` for model tests, `@constructive-io/ui`, `lucide-react`).
- `id: 'storage'`, `title: 'Storage'`.
- **Database:** the Desktop project's `databaseId` when there is one,
  otherwise a database ID the user types once (remembered for the session),
  the same rule the Flows plugin uses.
- **Buckets:** list `buckets(where: { databaseId })`; "New bucket" asks for a
  key and private/public, then `createBucket` followed by
  `provisionBucket({ bucketKey })`. `actorId` is the signed-in user's id, from
  `currentUser { id }` on the `auth` service (verified: returns
  `00000000-0000-0000-0000-000000000002` for the local admin).
- **Upload:** pick a file → sha256 in the renderer (`crypto.subtle.digest`) →
  `uploadFile({ bucketKey, databaseId, contentHash, contentType, size, filename })`
  → if `deduplicated`, show the existing file; otherwise
  `host.upload(uploadUrl, uploadHeaders, file)` with the headers unchanged →
  poll the file row until `status` is `uploaded` or `rejected`, then show it.
- **Files:** `files(where: { bucketId })` newest first, with status,
  MIME type, size, created time, and copy buttons for `id`, `bucketId`, `key`.
- All GraphQL goes through the generated SDK (`storage` and `auth` clients)
  behind one `src/graphql-adapter.ts`, added to `approvedAdapters` in
  `scripts/check-graphql.mjs`, the same shape as billing.
- Errors from the API are shown as they come back (e.g. a database the user
  has no storage rights on), never swallowed.
- Desktop registers it in `apps/desktop/src/plugins/installed.ts` and
  `apps/desktop/package.json` like the other plugins.

## Constraints

- Local development and testing only until the user asks to push. Nothing is
  pushed, no PR is opened.
- Desktop pins plugins to a git commit of constructive-desktop-plugins; for
  local testing the plugin package is linked or copied into Desktop's
  `node_modules`, and the Vite dev server is restarted (it caches
  `node_modules` transforms).
- Run `pnpm typecheck && pnpm lint && pnpm test` in constructive-desktop
  before calling it done (its CLAUDE.md), and the plugins repo's own checks.

## Verification

On the local `fun up` stack, in one Desktop instance started with
`apps/desktop/scripts/dev-app.mjs start`:

1. Create a private bucket in `constructive`
   (`028752cb-510b-1438-2f39-64534bd1cbd7`); it appears with a physical name.
2. Upload a PDF; the file row ends `uploaded`; its sha256 matches the local
   file.
3. Upload a file whose type the bucket refuses (if a bucket is created with
   `allowed_mime_types`) and see `rejected` with its reason.
4. Copy the `file_id` / `bucket_id` / `key` and confirm they match
   `constructive_storage_public.files`.
5. Show that a PUT to a URL not issued to the plugin is refused by main.

## Calls made after the builder check (author's calls, not user decisions)

- **Endpoint.** `storage` is derived as the API endpoint's sibling, like
  `usage`. Verified only on the local stack (`storage.localhost`); whether a
  hosted backend serves a `storage` sibling is unverified. If the service is
  unreachable the screen shows the host's error as is. Revisit before
  shipping beyond local.
- **Upload headers.** On the local stack `uploadHeaders` is exactly
  `Content-Type`, `x-amz-checksum-sha256`, `x-amz-meta-upload-id` (observed
  2026-12-08), none of which `assertPageHeaders` refuses
  (`guard.ts:182-205`). No guard change. If a backend ever signs over a
  forbidden header, the PUT is refused by main and the error is shown.
- **Mutation documents.** `IssuedUploads.recordFrom` records URLs only from
  documents that start with `mutation` (`guard.ts:119-153`), so every plugin
  mutation is written with an explicit `mutation` keyword. A test covers it.
- **MIME rejection test.** The New bucket form stays key + private/public.
  Verification step 3 creates its restricted bucket out of band (GraphQL
  with `allowedMimeTypes`) and only the upload goes through the plugin.
- **Local wiring.** While nothing is pushed, the plugin package (without its
  `node_modules`) is copied into Desktop's
  `node_modules/@constructive-desktop/plugin-storage`, which is what the git
  install produces, so it shares Desktop's React and SDK; a `link:` would load
  a second React from the plugins repo. The `installed.ts` / `package.json`
  registration is committed only with the git pin, when the user asks to push.
- **`deduplicated`.** When `uploadFile` answers `deduplicated: true` there is
  no `uploadUrl`; the plugin shows the existing file instead of uploading.

## Left to the builder

- Layout and wording of the screen, following the billing and flows plugins.
- Poll interval and timeout for the confirm step.
