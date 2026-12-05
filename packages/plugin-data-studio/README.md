# Data studio (experimental)

> Experimental, like the Workspace panes plugin it is built on. It is not in
> Desktop's installed plugins.

A table browser that contains no layout code of its own. It depends on
`@constructive-desktop/plugin-workspace` and hands it one `WorkspaceExtension`:

- **Panes:** `data.tables`, `data.table`, `data.record`, `data.schema`.
- **Commands:** `data.*`, with short words: `tables`, `table orders --where
status=paid`, `where status paid`, `unfilter`, `row orders 1002`,
  `describe orders`, `select orders`.
- **Layouts:** `studio` and `compare`, each a script of commands. `studio`
  puts a built-in editor and terminal beside the data panes.

Every click in a pane runs one of those commands, so a click, a typed line and
a hotkey are the same thing: clicking a row runs `row orders 1002`, clicking a
foreign key runs `row customers 1`, clicking a cell runs `where status paid`.

What the workspace gives it for free: splitting, moving and resizing its
panes, undo and redo, save and load, key bindings (`bind mod+o "table
orders"`), `help` and Tab completion for its commands, and a text view of
every pane.

A table pane's filter is stored in the pane's resource id
(`orders?status=paid`), so it saves and undoes with the workspace.

The data is a sample in `src/data.ts`; the plugin makes no request. Reading
real tables goes through the typed SDK behind the same functions.

```sh
pnpm --filter @constructive-desktop/plugin-data-studio dev   # http://localhost:5198
pnpm --filter @constructive-desktop/plugin-data-studio test
```
