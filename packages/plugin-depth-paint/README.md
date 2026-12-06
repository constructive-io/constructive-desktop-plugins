# Depth paint (experimental spike)

A small Workspace plugin: a 2D numeric depth-map editor beside a Vim3D terrain
pane. Desktop core and Vim3D source are unchanged. Install at build time like
the other first-party plugins, or run its independent browser harness:

```sh
pnpm install
pnpm --filter @constructive-desktop/plugin-depth-paint dev
# http://localhost:5196
pnpm --filter @constructive-desktop/plugin-depth-paint test
```

Paint raises or lowers terrain; flatten copies the stroke's starting sample,
and smooth blends toward a pre-stamp 3×3 average. Radius and strength are
normalized. The preview updates while drawing; releasing commits one command
and updates Vim3D. Pointer cancellation discards the preview. Undo, redo,
Workspace save/load and hashes include the map. The last stroke is also drawn
as a curve projected onto the terrain's actual triangles, not a separate
approximate height calculation. Drag the 3D canvas to orbit; scroll to zoom.

## Numeric contract

`/depth/map` is a typed `depth:map` FBP node, with one `map` object property.
`mapOf(state)` from `@constructive-desktop/plugin-depth-paint/state` reads it.
`heightGrid(map)` from `@constructive-desktop/plugin-depth-paint/model` returns
the **published Vim3D `HeightGrid` contract**:

```ts
{ columns: 49, rows: 49, heights: number[], extent: [-10, -10, 10, 10] }
```

Samples are row-major, `index = row * columns + column`; columns increase X,
rows increase Z, row zero is Z=-10. Grayscale samples are 0…1. World-space Y is
`low + sample * (high - low)` (initially 0…6). No canvas pixels, renderer
objects, typed arrays or independent data store enter persistence. Other
plugins can read the node or reference `/depth/map.map` through Workspace's
existing state helpers; there is no new flow evaluator or side-channel bus.

```text
layout depth-paint
depth.configure --low -2 --high 8 --brush raise --radius 0.12 --strength 0.15
depth.stroke --points '[[0.2,0.4],[0.8,0.6]]'
save terrain
undo
load terrain
```

The same commands are callable as `{name,args}` through `store.dispatch`.
`sceneText(map)` and `compileMap(map)` from the `/scene` export produce a
portable Vim3D scene and compiled scene respectively. Both panes register with
`depthExtension`; compose it with other extensions or import the plugin in a
build-time installed list. `depthPaintPlugin` supplies its own Workspace screen.

## Spike boundaries

- Fixed 49×49 interactive grid; imported maps are bounded to 129×129.
- Brush work visits only a stamp's bounds and interpolates sparse events.
  Drawing is capped at one animation-frame preview; history and scene compilation
  run once per completed stroke, not once per pixel or pointer event.
- The published `@vim3d/core` 0.10.0 heightfield and drape nodes do the geometry
  work. Webby's projection-map and terraform nodes are separate upstream work;
  this spike does not pretend they are already in that release.
- No arbitrary-mesh target picker, image import, NoData editing, pressure input
  or large-raster worker/tiling. Camera navigation is renderer-local, as in
  Vim3D; all authored map data and brush settings live in the Workspace graph.
