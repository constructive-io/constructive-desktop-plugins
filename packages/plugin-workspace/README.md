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

An extension can list in-flight context paths in `transient`, for example
`transient: ['/workspace/depth-preview']`. They still live in the FBP graph
while interacting, but the store omits them from saves, loads and undo/redo
snapshots. Only paths under `/workspace/` are allowed; authored data stays
durable. Extensions that do not opt in keep their existing behavior.

An extension can name the Workspace version it was built for:
`workspaceVersion: 1` (`WORKSPACE_VERSION` in the kit when it was written). A
Desktop plugin offered as a pane can set the same field. Workspace does not
load one built for a version it is not compatible with, and shows the reason
above the toolbar instead of failing when the plugin is used. A plugin that
names no version loads as before.

### Commands

A command is declared once with `defineCommand`. The declaration gives the
terminal line, help, completion and validation, the types of the handler's
arguments, and a function that makes the command:

```ts
import { arg, defineCommand } from '@constructive-desktop/plugin-workspace/kit';

export const open = defineCommand({
  name: 'notes.open',
  aliases: ['note'],
  summary: 'Open a note beside the pane.',
  args: {
    path: arg.path().positional(),
    side: arg.enum(['left', 'right']).default('right').alias('s'),
    pinned: arg.boolean().optional(),
  },
  // (state, { path: string; side: 'left' | 'right'; pinned?: boolean })
  run: (state, { path, side }) => insertNote(state, path, side),
});

open({ path: '/todo.md' }); // { name: 'notes.open', args: { path: '/todo.md' } }
```

`arg` has `string`, `number`, `boolean`, `enum`, `array`, `json`, `object`,
`address`, `path` and `resource`, each with `.positional()`, `.optional()`,
`.default(value)`, `.alias(letter)`, `.describe(text)` and
`.complete(state => suggestions)`; an array also has `.variadic()`. UI code
sends `open({ path })` and never builds a line of text, so a path with a space
or a quote in it needs no care.

On a terminal line the same command reads `note /todo.md -s left`,
`note /todo.md --side=left` or `note --path "/my notes.md" --no-pinned`.
Several commands go on one line with `;` between them; they run in order, each
on what the one before left, and stop at the first that fails. A value of the
wrong type is refused with the place in the text it is at. Pipes, `&&` and `||`
are refused by name. `parseScript` (the kit) gives the statements and words of
a line with their spans, for highlighting or a linter.

`run` is the change to the workspace: pure and synchronous, so it can be undone
and replayed. What a command does outside the workspace goes in `effect`, which
may be async and works with the services the host gives the store:

```ts
declare module '@constructive-desktop/plugin-workspace/kit' {
  interface WorkspaceServices {
    files: { read(path: string, signal: AbortSignal): Promise<string> };
  }
}

export const cat = defineCommand({
  name: 'notes.cat',
  summary: 'Print a note.',
  args: { path: arg.path().positional() },
  effect: ({ path }, { services, signal }) => services.files.read(path, signal),
});

createWorkspaceStore({ extensions, services: { files } });
```

An effect reads the state with `getState()`, changes it with
`dispatch(command)`, and prints with `print(text)` or by returning text.
`store.run(command or line)` resolves when every effect is done;
`store.dispatch` returns at once with the result `pending`. Undo, redo, save,
load and status are commands of this kind, over `services.history` and
`services.saves`.

### React

`@constructive-desktop/plugin-workspace/react` reads the store with
`useSyncExternalStore`. A component renders again only when what it selected
changed. The screen provides the store, and each pane its own id, so a pane
uses the hooks with no setup:

```tsx
import {
  useCommand,
  useCommandEffect,
  usePaneContext,
  useWorkspace,
} from '@constructive-desktop/plugin-workspace/react';

function Notes() {
  const cwd = usePaneContext('cwd');
  const focus = useWorkspace((state) => state.view.focus);
  const openNote = useCommand(open); // (args: { path: string; ... }) => result
  const { run, pending, error } = useCommandEffect(cat);
  ...
}
```

`useWorkspace(selector, isEqual?)` takes `shallowEqual` for a selector that
makes a new array or object. `useDispatch`, `useHistory`, `usePane` and
`useCommandLog` are the rest. Outside the screen, wrap the tree in
`<WorkspaceProvider store={store}>`. A command sent from inside a pane acts on
that pane unless its arguments name another. The store keeps every node a
change did not touch as the same object, and a command that changes nothing
gives the same state, which is what makes selectors cheap.

### Properties

An extension that keeps nodes describes what can be set on each type with FBP
property definitions (`PropDefinition`: a type, a default, `options`, a
`schema` range) and reads and sets them through the kit: `propsOf` and
`paramsOf` give each property's value, `withProp` checks a new value against
its definition and returns the node with it set. A node stores only the values
that differ from their defaults, so a saved workspace holds what was set and
nothing else. `plugin-flow-graph` is the worked example.

Definitions written with `defineProps` give `propsOf` the type of each value,
so `propsOf(node, definitions).size` is a number and a property with `options`
is one of them, with no cast.

### Data and context

The graph is the whole workspace: `save` writes it and nothing else.

An extension keeps its data as a folder of nodes under its own id
(`folderOf`), so every node has a path such as `/graph/price` and
its values are props.

`setAt(state, path, node)` is the one way to write the tree: it puts a node at
a path, in place of the one there or as a new one, and takes it away for
`null`. An extension's data and what it shows are set the same way:
`setAt(state, '/graph', folder('graph', flow))` and
`setAt(state, '/workspace/graph', shown('graph', { selected }))`.

What the workspace shows is in the graph too, in a context node that is not
on screen. `/workspace` holds the pane in use (`focus`) and the group it is in
(`scope`); `/workspace/<id>` holds what an extension shows of its data, such as
a selection or the last results (`viewOf`). A press or a key in a
pane makes it the pane in use, and a command with no target, from the bar or
the palette, acts on it. A saved workspace opens where it was left. A change
to the context alone is not an undo step.

### Targets, tabs and followers

Every pane is a process: its folder (`cwd`), what it shows (`resource`) and
what is selected in it (`selectionOf`). Its id is the process id, and stays
the same when the pane moves or is grouped. `ps` lists them.

The context node keeps three more pointers, all by pane id, and `pointed`
keeps them true after every command:

- `recent`: the panes in the order they were last used. A tab group
  (`workspace:tabs`) shows whichever of its tabs was used last, so switching
  tabs is not an undo step, and closing a tab shows the one used before it.
- `target`: the last pane used that a file may open in. Editors and previews
  are targetable; a tree, a terminal or a follower is not, so using one leaves
  the target where it was (`set targetable false` changes it for one pane).
- `active`: the last pane used that has a process of its own.

`open` puts a file in, in order: the pane named with `--pane`, the pane that
already shows it, the pane the opener is linked to (`link /editor --target
/tree`), the target, a new pane. In that pane it takes over an empty editor or
a preview tab, and is otherwise a new tab. `open --preview` (one click in the
explorer) makes a preview tab, which the next preview replaces; opening the
file again without it (a double click), or `pin`, keeps the tab.

A follower shows another pane's process in place of its own: `follow active`
(or `--follow active` on `insert`) for whichever process is in use, `follow
/app-tsx` for one pane. `followed(state, pane)` gives a pane body the folder
and file to show, so any pane kind can follow. A properties pane always does.

When the pane a link points to closes, the link is dropped and the target is
used. When the pane a follower is pinned to closes, the follower follows the
active process. Both are part of the same change, so one undo brings back the
pane and what pointed at it.

### Hashes

Every node has a content hash made of its own values and the hashes of the
nodes inside it (`hashOf`, `store.hash('/graph')`). A change moves the hash of
that node and of each folder above it, and of nothing else: moving to another
pane changes `/workspace` and the root, and `/graph` keeps its hash. The hash
does not depend on the order nodes, props or keys are written in.
`changedPaths(before, after)` lists the nodes that differ, and `status` shows
what changed since the workspace was saved or loaded.

The hashes are for telling what changed. A version kept in a store is known
by the id that store gives it.

### References

A property can take its value from another node instead of holding one:
`{ ref: '/graph/price' }` (`withRef`, `refOf`). No wire is stored for it.
`linksOf` works the wires out from the nodes when they are needed, to run the
flow, refuse a loop or draw the line, and `propsOf` with a resolver gives each
property the value of the node it names, checked like a typed one. In the flow
graph, `refer label.prefix price` sets one.

A reference can also name a value anywhere in the workspace, as a node's path
and a prop: `/workspace.focus` is the pane in use (`valueAt`).
`refer label.prefix /workspace.focus` makes a flow node read it when the flow
runs.

### A flow that controls the workspace

A flow reads the workspace through references, and changes it through
`workspace:command` nodes. The value of one is a command line, with `{in}`
replaced by what is wired into `in`; it gives nothing when its `when` input
(or prop) is false, 0 or empty. `run` computes the flow, then runs each line
the command nodes gave as if it were typed, in the order they ran: any
command of the workspace or of a plugin, so a flow can open, move and size
panes, set props and drive other plugins.

```
add-node const:number --name share
param value 3
add-node workspace:command --name resize
param line "set sizes {in},1 --target /split1"
connect share resize
run                                  # ran: set sizes 3,1 --target /split1
```

The run and everything it changed are one undo step. A line that is refused
refuses the whole run, and a flow cannot run `run`, `undo`, `redo`, `save`
or `load`. `layout control` builds a flow that lays out its own panes.

### Subnets and promoted parameters

A subnet is a node with nodes of its own (`type: 'subnet'`, with `nodes` and
`edges`). What it takes, gives and can be set to is not stored on it: it is
read from three kinds of node inside it, `graphInput`, `graphOutput` and
`graphProp` (`derivePorts`, `derivePropDefinitions`).

A parameter of a node inside is made a parameter of the subnet by promoting
it (`promoteParam`). That adds a `graphProp` beside the node, with the type,
default, range and options the parameter had, and points the parameter at it
with a reference that is relative to the subnet (`{ ref: './prop_rate' }`), so
the subnet can be renamed, moved or copied. The value set from outside is an
ordinary property of the subnet node, stored only when it differs from the
default. Promoting again one level up works the same way.

A promoted parameter also says how its field is shown: a `label`, a `group`
(a titled section), an `order`, and a `row`. Parameters with the same group
and row sit side by side. `paramsSchema` gives the JSON Schema of a list of
parameters and `paramsLayout` their sections and rows; the Parameters pane
makes its form from the two with the Blocks renderer (`ParamForm`,
`paramsDocument` and `paramWidgets` in `plugin-parameters`).

In the flow graph:

```
subnet pricing --nodes tax,rate,total,label
dive pricing
promote rate.value --as rate --label "Tax rate" --group Tax --min 0 --max 1
promote label.prefix --as currency --group Display --row money
promote label.decimals --as decimals --group Display --row money
surface
param rate 0.1 --node pricing
```

`layout subnet` builds this example, and `demote rate.value` takes a
promotion back.

The subnet and parameter helpers (`derivePorts`, `derivePropDefinitions`,
`promoteParam`, `unpromoteParam`, `paramsSchema`, `paramsLayout`) come from
`@fbp/spec` and are re-exported by the kit.

### A subnet made into a type

`define pricing` makes the subnet a type. What was inside it is kept once, at
`/definitions/pricing`, and the node in the flow becomes an instance: a node
of type `asset:pricing` (the FBP `category:name` of a definition) that holds
only the values set on it.

```
define pricing                      # the subnet becomes the type "pricing"
add-node pricing --name local       # another node of that type
param rate 0.05 --node local        # with its own values
inline local                        # a subnet again, with its own copy
```

Every instance runs the one definition with its own inputs and parameters,
and shows the same parameter window the subnet did. An instance cannot be
entered (`dive`, or Enter on the canvas): like any other node it has nothing
inside. A type reads nothing outside itself, so a parameter that refers to a
value elsewhere is promoted before the subnet is made a type.

The converting and the looking up are `defineSubnet`, `instanceToSubnet` and
`findDefinition` of `@fbp/spec` 1.5.0. As an FBP graph, `/definitions` is the flow's `definitions`: each node there
is the `graph` of a `NodeDefinition`, with its ports and parameters read from
its boundary nodes.
