# Flows for Constructive Desktop

Open **Flows** from Desktop's sidebar tool menu to browse, edit, save drafts of,
and run Compute graphs. The plugin uses Constructive Blocks for the editor and
the Desktop plugin SDK for authenticated Compute GraphQL requests.

The package ships source for Desktop's renderer build. Desktop supplies the
plugin host SDK, React, and Blocks peers. Flows pins the published generated
`@constructive-io/sdk` for Compute operations. See the
[workspace README](../../README.md) for local typechecking and tests.

`flows-api.ts` uses the generated Compute ORM and its selection types.
`graphql-adapter.ts` routes generated documents and variables through the
Desktop host, which owns authentication. Keep new selections and operations
in the generated SDK API; never hand-write GraphQL or duplicate server types.

## Live authoring tests

Use a disposable local Constructive stack and a signed-in Desktop development
session. In a separate Desktop worktree, replace the Flows dependency in
`apps/desktop/package.json` with a `link:` path to this checkout's
`packages/plugin-flows`, relative to `apps/desktop`. Keep the existing
`installed.ts` entry. Install both workspaces, then start Desktop from its root:

```sh
pnpm start -- --remote-debugging-port=9222 --use-mock-keychain
```

From the plugins workspace, run:

```sh
FLOWS_E2E_DESKTOP=/path/to/desktop-worktree pnpm e2e
```

The suite attaches to the Electron renderer using Desktop's Playwright install.
It checks the UI and reads saved state via authenticated Compute GraphQL. It
creates uniquely named test stores and attempts to delete them afterward.
The signed-in account must be able to create, save and delete stores; the suite
does not bypass Compute authorization. Set `FLOWS_E2E_CDP` if you used a
different CDP port, `FLOWS_E2E_COMPUTE` if you used a different localhost
Compute endpoint, and `FLOWS_E2E_SCOPE` if the authorized local scope cannot be
inferred from an existing store. This suite is not run in PR CI.

The canvas tests cover palette search and drag-in, bulk insertion, boundary
nodes, quick insert, typed ports, wiring, selection, duplication, layout, and
subnet navigation. The model operations adapt the original editor's
[`GraphContext.tsx`](https://github.com/constructive-io/constructive-db/blob/main/fbp/graph-editor/src/context/GraphContext.tsx)
and [`graphTransform.ts`](https://github.com/constructive-io/constructive-db/blob/main/fbp/graph-editor/src/utils/graphTransform.ts);
the plugin does not depend on that editor.

For debugging, choose an output target, edit graph input values or their JSON
overrides, and use **Preview locally** or **Run on server**. Local preview runs
required-field validation first; platform-only nodes use a payload stand-in,
so preview is not a substitute for a Compute run. The server run panel shows
steps, child invocations and canvas execution state. **Execution history**
reloads an earlier run's state without replacing the current graph.

Run and execution inspection adapt the original
[FlowsPanel.tsx](https://github.com/constructive-io/constructive-db/blob/main/ui/core/src/panels/FlowsPanel.tsx);
all server operations go through the plugin host's Compute GraphQL endpoint.

The store list follows the Desktop project's database ID when available and
otherwise uses the current store's scope. With neither available, provide a
Compute scope UUID when creating a store or saving a new flow. Use **Refresh
flows** to reload the list.

Turn on **Autosave** for an active store to save edits one second after you
stop editing. **Commit timeline** opens saved snapshots. **Undo commit**
(`Ctrl/⌘+Z`) and **Redo commit** (`Ctrl/⌘+Shift+Z` or `Ctrl/⌘+Y`) move through
saved commits; they do not undo individual edits. Saving an older snapshot
creates a new commit parented to that snapshot and moves the draft ref to it.
