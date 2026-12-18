# Workspace demo

One page that loads every plugin in this repository, the way Desktop's
installed-plugin list does. Use it to show or try the plugins together without
Desktop, a platform login or a backend.

## Run it

From the repository root, with the private Desktop SDK available in the
sibling `constructive-desktop` checkout:

```sh
pnpm install
pnpm --filter @constructive-desktop/workspace-demo dev
```

Open `http://localhost:5197`. The **Layouts** bar at the top switches screens:

| Layout                                  | Shows                                                        |
| --------------------------------------- | ------------------------------------------------------------ |
| `ide`, `review`, `debug`, `grid`, `zen` | Workspace panes: explorer, editors, terminals, chat, changes |
| `studio`, `compare`                     | Data studio                                                  |
| `graph`, `control`, `subnet`            | The flow-graph canvas                                        |
| `pipeline`                              | A flow with Parameters, Inspector and Run log panes          |
| `asset`                                 | A subnet with promoted parameters and its parameter window   |
| `c3d`                                   | The Constructive3D scene editor                              |
| `building-studio`                       | A parametric building: plan, 3D model and schedule           |
| `depth-paint`                           | Paint a depth map and see it as terrain                      |

**Commands** (or `Ctrl+K`) opens the palette. Each layout takes over the
window; panes from any plugin can be added to it from the palette.

## How it works

`dev/main.tsx` imports each plugin package. Each one registers its panes,
commands and layouts with the Workspace as it loads, so adding a plugin to the
demo is one import and one `devDependencies` entry. The `pipeline` and `asset`
layouts are defined here because they combine several plugins.

There is no backend: the stand-in host answers every platform query with an
empty list, so Flows and Platform billing show their empty states.

The 3D plugins must share one version of `@constructive-3d/core`, `@constructive-3d/threejs` and
`three`. Two versions on one page break each other's scenes.
