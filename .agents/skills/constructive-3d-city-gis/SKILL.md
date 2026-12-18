---
name: constructive-3d-city-gis
description: Build view-scoped Constructive3D city apps using live public GIS data. Use for projecting elevation, footprints, trees, parks or boundaries, composing reusable geometry, previewing in Three.js, or baking a Blender Cycles view.
---

# Build a Constructive3D city view

1. **Start with one view.** Follow the [Constructive3D specification](https://github.com/constructive-io/constructive-3d/blob/main/docs/SPEC.md). Pick a small starting bbox and use the city's local data catalog alongside [`constructive-3d-public-data`](https://github.com/constructive-io/constructive-3d/blob/main/.agents/skills/constructive-3d-public-data/SKILL.md). Prove terrain and one vector layer work before adding city-wide navigation.
2. **Keep one coordinate frame.** GeoJSON positions are `[lon, lat]`; project them with `geodeticToScene(origin, lat, lon)` from `@constructive-3d/core`, or use [`@constructive-3d/geojson` conversion helpers](https://github.com/constructive-io/constructive-3d/blob/main/packages/geojson/README.md). Use the same origin for geometry, terrain and camera: +X east, +Y up, −Z north, metres. Terrarium heights from `readTerrarium` are relative to the sampled DEM height at the origin, not ellipsoid heights. Don't mix absolute heights into that frame without conversion.
3. **Build reusable geometry.** Keep readers in the host and connect typed ports in the scene. Add operators with `add /ctx/name [ctx:][ns::]name[::ver]`. Feed the grid to `heightfield`; connect its `heightfield` output to `heightSample` or `drape`. Connect the sampled `height` to `extrude`'s `base` for simple footprint rings; use a hole-aware `mesh` for courtyard footprints. Point markers and boundary lines can drape; polygon fill interiors don't drape automatically. Decide how to handle missing terrain and label estimated building heights.
4. **Preview the moving view.** Use [`constructive-3d view`](https://github.com/constructive-io/constructive-3d/blob/main/packages/cli/README.md#view) or [`Constructive3DPlayer` with `Constructive3DViewControls`](https://github.com/constructive-io/constructive-3d/blob/main/packages/threejs/README.md). For streamed vectors, wire `tileSource` to compatible host-provided tile builders. The `terrarium` scene binding loads its declared bbox once; the host must load a new bounded grid to follow camera motion.
5. **Bake the shot.** Share projection and geometry conversion between preview and export. Bake the chosen view into ordinary scene geometry and render it with [`constructive-3d-blender`](https://github.com/constructive-io/constructive-3d/blob/main/packages/blender/README.md). Browser-only tile groups and live terrain bindings aren't picked up by that CLI.
6. **Check the result.** Inspect requests while panning, compare a terrain point against its marker or building base, and open a small Cycles frame before a full render. Report the bbox, source coverage and caps, fallback heights or omitted features, and what was or wasn't verified.

For packaged geometry, declare the host-provided library with
`use @constructive-3d/<pkg>` (for example, `use @constructive-3d/buildings`).
Use a camelCase operator name such as `c3d::buildingRow`, or bind it to a
scene-local name with `use c3d::buildingRow as streetRow`. The
[`constructive-3d-scenes` skill](https://github.com/constructive-io/constructive-3d/blob/main/.agents/skills/constructive-3d-scenes/SKILL.md)
covers operator resolution and gives a complete scene.

## Extend in a city repository

Install this skill unchanged. In the downstream repository, add a separate
`<city>-data` skill beside it with the city's endpoints, field mappings,
default bbox, local quirks and attribution. Point that skill back to this
workflow rather than copying it. Keep project-specific styling and scene code
in the city app.

See the [San Francisco walkthrough](https://github.com/constructive-io/constructive-3d/blob/main/readme.md#credits)
for a worked example, not a required dataset.
