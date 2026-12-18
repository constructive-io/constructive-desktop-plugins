# Building studio

Experimental Workspace panes for shaping a building: a form, its floor plan, a
Constructive3D model and a schedule of what it is made of.

```sh
pnpm --filter @constructive-desktop/plugin-building-studio dev
pnpm --filter @constructive-desktop/plugin-building-studio test
```

## One node, four views

The building is one typed FBP node, `building:spec` at `/building/spec`, in the
Workspace graph. It stores only the properties that differ from the defaults
(floors, floor height, plan, width, depth, seed, growth, window size and
spacing, roof), so it saves, loads, undoes and content-hashes with the rest of
the workspace. Nothing derived is stored: the outline, windows, 3D scene and
schedule are computed from those properties each time.

| Pane                | Shows                                                            |
| ------------------- | ---------------------------------------------------------------- |
| `building.form`     | The properties, as plan buttons and sliders                      |
| `building.plan`     | The floor outline with its windows                               |
| `building.model`    | The building in Constructive3D: body, floor slabs, windows, roof |
| `building.schedule` | Height, area, glazing and a count per BIM (IFC) class            |

Plans are `rectangle`, `l`, `u`, `t` and `lsystem`, which grows a plan from a
seed. `footprint`, `openings` and `summary` from
`@constructive-desktop/plugin-building-studio/model` return the outline, window
positions and schedule; `sceneText` from `/scene` returns plain Constructive3D scene text
built from published geometry nodes; `buildingOf(state)` from `/state` reads the
building.

## Commands

```text
layout building-studio
building.set --floors 12 --plan lsystem --seed 7
building.report
building.reset
```

The building also shows in the shared Inspector and Parameters panes.

To see this plugin beside every other one in a single page, run the
[Workspace demo](../workspace-demo) and pick the `building-studio` layout.
