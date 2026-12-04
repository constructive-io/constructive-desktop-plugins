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
FLOWS_E2E_DESKTOP=/path/to/desktop-worktree \
FLOWS_E2E_DATABASES=<database-id>,<other-database-id> pnpm e2e
```

The suite attaches to the Electron renderer using Desktop's Playwright install.
It checks the UI and reads saved state via authenticated Compute GraphQL. Set
`FLOWS_E2E_DATABASES` to the IDs of two databases that the signed-in account
owns, separated by a comma. The suite creates uniquely named test stores there.
Compute does not let accounts delete stores yet, so the suite lists the ones it
leaves behind. Set `FLOWS_E2E_CDP` if you used a different CDP port, and
`FLOWS_E2E_COMPUTE` if you used a different localhost Compute endpoint. This
suite is not run in PR CI.

The canvas tests cover node search and drag-in, bulk insertion, boundary
nodes, quick insert, typed ports, wiring, selection, duplication, layout, and
subnet navigation. The model operations adapt the original editor's
[`GraphContext.tsx`](https://github.com/constructive-io/constructive-db/blob/main/fbp/graph-editor/src/context/GraphContext.tsx)
and [`graphTransform.ts`](https://github.com/constructive-io/constructive-db/blob/main/fbp/graph-editor/src/utils/graphTransform.ts);
the plugin does not depend on that editor.

Click a node to open its card. The card shows each input as a field, or as the
wire that fills it, and each output with its last value. A typed value is saved
in the node's `props` under the input's name. The engine reads inputs from wires
only, so `wireValues` adds a `graphProp` node and a wire for each typed value
just before a run. The play button runs only that step and the steps it needs.
It asks first when one of them is marked `volatile`, such as `email:send`.

The **Kitchen sink** example uses every kind of step, input and wire. Use it to
check a change to the canvas or the card.

**Run** starts the flow on the server, and a chip on the canvas shows its
progress and stops it. Click the chip to see each step and its result. The arrow
beside **Run** has **Preview locally** and **Inputs and output**, where you
choose the output and edit the inputs. A local preview checks required fields
first, and names a step that only runs on the server. **Past runs** shows an
earlier run on the canvas without replacing the current graph.

Run and execution inspection adapt the original
[FlowsPanel.tsx](https://github.com/constructive-io/constructive-db/blob/main/ui/core/src/panels/FlowsPanel.tsx);
all server operations go through the plugin host's Compute GraphQL endpoint.

Flows are saved in the project's database. The flow list follows the Desktop
project's database ID when available and otherwise uses the open flow's database.
With neither available, the first save asks for a database ID. The list reloads each time you open it.

The **More actions** menu has **Autosave**, which saves one second after you
stop editing, and **Versions**, which opens saved snapshots. Undo
(`Ctrl/⌘+Z`) and redo (`Ctrl/⌘+Shift+Z` or `Ctrl/⌘+Y`) step through edits and
opened versions. Saving from an older version creates a new commit parented to
that version and moves the draft ref to it.
