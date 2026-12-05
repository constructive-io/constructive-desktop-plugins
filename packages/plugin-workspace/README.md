# Workspace panes (experimental)

> Experimental. Its commands, saved format and exports can change without
> notice, and it is not in Desktop's installed plugins.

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
- `set <prop> <value>` changes one prop of a pane or a split. Dragging a
  divider writes sizes straight to the two frames, then runs one `set` for
  the split's `sizes`: the state then matches the screen, so nothing redraws.
- Keys are state too (`src/keys.ts`): a map from a key to a terminal line,
  kept in the graph's `meta`, changed with `bind`, `unbind` and `keys.reset`,
  listed with `keys`. The backtick key runs `toggle-terminal`, which opens or
  closes a terminal along the bottom.
- Ctrl+K (or the Commands button) opens a palette over the same registry the
  terminal runs, plugin commands included, with the keys bound to each
  command (`src/palette.ts`). A command that needs arguments is put on the
  command line instead of run. `bind mod+k ...` takes the key back.
- A group is an FBP `subnet`, so `@fbp/spec` paths and `validateGraph` from
  `@fbp/evaluator` read a saved workspace as they read any flow.
- React renders the state and sends commands (`src/workspace-screen.tsx`). Each
  pane keeps one DOM host, so it keeps its state when the layout moves it.

The built-in demo files, chat and preview are stand-ins. The optional Desktop
window described below composes Desktop's actual live surfaces instead.

## Opt-in Desktop window

When a Desktop host supplies `PluginHost.shell`, Workspace's optional `Window`
screen composes its live sidebar, chat and tools as singleton panes. Open
Workspace as a normal tab and choose **Use as Desktop**. Desktop still starts
in its classic layout; this choice is not restored automatically on launch.

The initial `desktop` layout hides Workspace chrome and uses the native panel
renderer, divider styling and sidebar controls. The native components remain
owned and mounted by Desktop: moving their DOM hosts doesn't recreate their
composers, open files, dialogs or plugin state. Layout saves contain placement,
not chat state or credentials.

Choose **Customize layout** in the sidebar's Workspace menu for commands:

```text
move left /desktop.sidebar --target /desktop.chat
save my-desktop
undo
redo
load my-desktop
layout desktop
```

`desktop.sidebar`, `desktop.chat` and `desktop.tools` focus or reopen a live
surface without duplicating it. Registered plugins can share the same layout.
Use **Return to Desktop**, or **Ctrl/Cmd+Alt+W**, to leave the window even if a
custom layout has removed its sidebar.

## Run it

```sh
pnpm install
pnpm --filter @constructive-desktop/plugin-workspace dev   # http://localhost:5199
# WORKSPACE_DEV_PUBLIC=1 serves it to other hosts, for a preview proxy
pnpm --filter @constructive-desktop/plugin-workspace test
```

To open it in Desktop, add `workspacePlugin` to `src/plugins/installed.ts` as
Flows is added.

## Extending it from another plugin

Another plugin adds panes, commands and layouts with one `WorkspaceExtension`
(`@constructive-desktop/plugin-workspace/kit`) and renders the workspace with
it:

```tsx
import WorkspaceScreen from '@constructive-desktop/plugin-workspace/screen';

<WorkspaceScreen extensions={[dataExtension]} initialLayout="studio" />;
```

Pane kinds and commands must be named `<extension id>.*`; a duplicate command
word, layout or extension id is refused when the workspace starts. The
extension's pane kinds are accepted by `insert` and `split`, and its commands
get help, completion, undo and key bindings like the built-in ones.
`plugin-data-studio` is the worked example.

An extension can name the Workspace version it was built for:
`workspaceVersion: 1` (`WORKSPACE_VERSION` in the kit when it was written). A
Desktop plugin offered as a pane can set the same field. Workspace does not
load one built for a version it is not compatible with, and shows the reason
above the toolbar instead of failing when the plugin is used. A plugin that
names no version loads as before.

### Properties

An extension that keeps nodes describes what can be set on each type with FBP
property definitions (`PropDefinition`: a type, a default, `options`, a
`schema` range) and reads and sets them through the kit: `propsOf` and
`paramsOf` give each property's value, `withProp` checks a new value against
its definition and returns the node with it set. A node stores only the values
that differ from their defaults, so a saved workspace holds what was set and
nothing else. `plugin-flow-graph` is the worked example.

### Data and view

An extension keeps its data as a folder of nodes under its own id
(`folderOf`, `setFolder`), so every node has a path such as `/graph/price` and
its values are props. What it shows of that data (a selection, the last
results) goes in the view (`viewOf`, `setView`). `save` writes the graph
alone; the view is not saved and a change to it is not an undo step.
