# Workspace panes (prototype)

A frontend-only prototype of a workspace made of panes, where every change is a
command. Plan: [constructive-planning#2630](https://github.com/constructive-io/constructive-planning/issues/2630).

- The workspace is one JSON object in the FBP graph format: panes, splits and
  groups are nodes, and edge order is the order on screen (`src/model.ts`).
- A command is a name plus JSON arguments (`src/commands.ts`). The terminal
  syntax (`insert-pane left terminal --cwd /workspace`) is parsed into that
  form (`src/parse.ts`); help and Tab completion come from the same declaration.
- The store runs commands, keeps undo and redo, and saves through a small port
  that only sees a name and JSON text (`src/store.ts`).
- Layouts are scripts of commands (`src/layouts.ts`).
- A plugin's commands sit under its own name; the `ide.*` commands give each
  pane its own folder (`src/ide-commands.ts`).
- React renders the state and sends commands (`src/workspace-screen.tsx`). Each
  pane keeps one DOM host, so it keeps its state when the layout moves it.

The files, the chat and the preview page are stand-ins. No request leaves the
page.

## Run it

```sh
pnpm install
pnpm --filter @constructive-desktop/plugin-workspace dev   # http://localhost:5199
pnpm --filter @constructive-desktop/plugin-workspace test
```

To open it in Desktop, add `workspacePlugin` to `src/plugins/installed.ts` as
Flows is added.
