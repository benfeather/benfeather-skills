# Refine a generated model

Turning a generated model (Tripo, Meshy, Hunyuan3D, a scan) into a game asset. Generated meshes arrive as dense triangle soup (500k–2M triangles), with stray shells and open edges, wobbly surfaces, small detail melted soft, parts fused together, shadows baked into the colour, fragmented UVs, and no real-world scale. Decimating and smoothing that mesh keeps the lumps and loses the detail. The cure is to **bake**: build a clean low-poly mesh, then carry the detail across from the untouched original in a normal map, and the colour in fresh textures.

Hard-surface parts (vehicles, machines, architecture, furniture, moving mechanical parts) take the Remodel path from the start: the generated mesh is their size and shape reference, never the surface you repair. The `asset-pipeline` skill's split says which parts those are.

The build script runs these steps in order; each step's helpers are in `blendkit` (see each module's docstrings).

## 1. Import and keep the source

Import the generated file with `blendkit.normalize.import_source`, merging vertices on import. `blendkit.scene.stash` moves it into the hidden `SRC` collection, which nothing edits: it is the bake source, the reference for proportions, and the fallback when a destructive step fails. Each later step works on a copy from `scene.working_copy`.

## 2. First audit

Run `blender-dev audit` on the import and render a sheet against the concept (verify.md). Stop here, before anything destructive, when the model is **wrong at the source**:

- the silhouette or proportions are wrong against the concept;
- parts fused together that must move or come apart (a lid, a hand and its weapon, fingers);
- heavy shadows or highlights baked into the colour;
- invented sides or back that don't match the concept;
- the budget can't hold the silhouette.

Blender can't cheaply fix a wrong shape. The report says what's wrong and what to change in the turnaround or the generation settings, by the `asset-pipeline` skill's references/turnaround.md and references/tripo.md: most often a pose that keeps parts apart, separate views, or generating with parts.

## 3. Normalise

Turn the front to −Y, scale to the brief's real size (measured against the concept and the spec, never a remembered constant), put the origin where the brief says, and apply the transforms.

## 4. Repair

On a working copy, `blendkit.repair` welds, drops loose, degenerate and crumb geometry, untangles faces past two on an edge, fills only small holes and clears imported custom normals (its docstrings give the order and thresholds). A large open border is fixed by remodelling, since filling it invents geometry. Keep the source's winding (`orient="source"`, the default): `orient="recalc"` turns Tripo's welded folds inside out, and a large `flipped_faces` share on a source that renders right raw means the rule got it wrong.

The repaired copy is the **high-poly** the bake reads; `SRC` stays as imported.

## 5. Choose the path

Choose per part, since one asset can mix them (a statue's figure baked, its plinth remodelled):

| Path               | When                                                                                                                                    | Steps                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Bake** (default) | most props and organic shapes                                                                                                           | `blendkit.reduce.decimate_to` cuts a copy of the high-poly to the budget, with thin tips protected by a vertex group; check the silhouette on the sheet. At `reached: False`, shrink the protected area rather than forcing the cut. Decimation folds slivers, flattens thin plates into fins and pushes sheets through each other, which the audit's `folds` and `self_intersections` gates fail: run `repair.repair`, `repair.unfold`, `repair.repair` on the cut copy (unfold's docstring says what it removes). New UVs, then the full bake from the high-poly: normal, base colour, ORM. |
| **Remesh**         | the high-poly is too broken to decimate cleanly (hundreds of shells, open borders), or the part will deform under a rig and needs quads | `blendkit.reduce.remesh_quads` on a copy, with `reduce.reduce` as the fallback chain. The result shrinks slightly (its report gives `ground_shift_m`), so set the origin again after the bake. Then new UVs and the full bake.                                                                                                                                                                                                                                                                                                                                                                |
| **Remodel**        | hard-surface parts whose flats or edges came out lumpy or soft: furniture, machines, architecture, anything with straight lines         | Build the part from primitives and modifiers over the high-poly as a guide (model.md). Bake **colour only** from the high-poly, since its normals would print the lumps.                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **Decimate only**  | background props seen small and far, whose generated textures survive reduction                                                         | Decimate to budget and keep the generated UVs and textures. Render a UV checker: any visible stretch moves the part to the Bake path.                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

## 6. UVs and bake

Follow materials.md: unwrap the low-poly, then bake from the high-poly with a cage. Name the bake source in the build script's header.

## 7. Clean the colour

- **Baked lighting**: regenerating with Remove Lighting is the real fix. In Blender, dividing the colour by a baked AO map (an emission bake) lifts crevice shadows, but it amplifies noise where AO is near zero; check the sheet's material view for blotches.
- **The palette**: pull the colours to the project's palette where the spec gives one, and set the roughness from its material table.
- **Texture size**: downsize to the brief's limit.

## 8. Shade and export

Shade smooth by angle (bpy.md), then export and verify (export.md, verify.md). The final sheet goes beside the concept and the first audit's sheet, so the reviewer sees what changed.
