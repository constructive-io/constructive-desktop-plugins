# Constructive3D editor

A Constructive Desktop plugin and a small Workspace pane extension. The web
Constructive3D viewer remains a player; the Desktop pane owns edits through Workspace
commands and its undo/redo history.

## Open it

Select the **Constructive3D** Desktop plugin tab, or insert **c3d.editor** from the
Workspace palette. `c3d` opens another initialized editor. The sample scene
works offline; this plugin needs no platform login or API calls.

Click a pane to give it keys. **Ctrl+W**, then **h/j/k/l**, moves between panes;
**s/v** splits below/right; **w** selects the next pane; **Escape** cancels
Workspace mode. The Workspace prefix takes priority over Constructive3D's own modes.

## One file, one state

**Save workspace** downloads the entire Workspace graph as `workspace.fbp`,
including its pane split tree, active pane, each scene, selection, mode and view.
**Open file** restores that file, imports a standalone scene `.fbp`, or
compiles a `.c3d` text scene. Replacing a scene or restoring a workspace is
one undoable command, not a second mutable document or a source-history log.

Each editor owns a `core:subnet` named `scene` inside its pane node. It uses
Constructive3D's public StorageGraph nodes and edges in the `constructive-3d` context. FBP's one
definitions table stays at the workspace root; scene-generated declarations
have content-based names so different scenes cannot replace each other's
types. Selection, mode and viewer state live under `/workspace/c3d`.

**Export scene** extracts a standalone Constructive3D StorageGraph, with only its
referenced declarations, for `fromStorageGraph()` in a web player. **Open in
graph** shows the saved subnet in the Flows pane without copying it. That view
can navigate and select nodes, but cannot edit or run the scene as JavaScript.
All modeling writes go back through the owning Constructive3D pane.

Commands share the same registry used by Workspace's palette and terminal:

| Command                        | Purpose                                     |
| ------------------------------ | ------------------------------------------- |
| `c3d`                          | Open an initialized editor                  |
| `c3d.source --text "…"`        | Compile and replace scene text atomically   |
| `c3d.import --graph '{…}'`     | Replace a standalone scene graph            |
| `c3d.edit "…"`                 | Apply a modeling command to the saved graph |
| `c3d.select --path /obj/block` | Save object selection                       |
| `c3d.mode move`                | Set this pane’s input mode                  |
| `c3d.reseed`                   | Increment a procedural node’s seed          |
| `c3d.view --viewer '{…}'`      | Save camera/display state                   |
| `c3d.graph`                    | Inspect this scene in Flows                 |
| `c3d.restore --graph '{…}'`    | Restore a whole workspace                   |

Commands targeting an editor accept `--target /pane-name`; otherwise they use
the selected pane. View/selection changes save with the workspace without
creating modeling undo steps. The command palette itself is transient UI;
opening it does not replace the pane’s saved editing mode.

## Develop

From the repository root, with the private Desktop SDK available in the
sibling `constructive-desktop` checkout:

```sh
pnpm install
pnpm --filter @constructive-desktop/plugin-constructive-3d dev
pnpm --filter @constructive-desktop/plugin-constructive-3d typecheck
pnpm --filter @constructive-desktop/plugin-constructive-3d test
```

The isolated Workspace renderer runs at `http://localhost:5194`. Desktop
installs the plugin at build time using a pinned repository commit and its
normal plugin manifest; there is no runtime plugin loader.

To see this plugin beside every other one in a single page, run the
[Workspace demo](../workspace-demo) and pick the `c3d` layout.
