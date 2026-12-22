// The audit check's arguments and help: python/audit.py does the work.
import type { CheckArguments } from './arguments.ts'

const notes = `Measures the asset's mesh objects (every mesh outside the SRC collection that isn't a bone's
custom shape, or --objects) and prints a gate table, then one line of numbers per object. Exits 1
when any gate fails, 0 when all pass. Topology is measured on a welded world-space copy of each
evaluated mesh (what the exporter writes), so glTF seam splits don't count as holes.

The finish audit runs on the exported .glb, which imports fresh: what the engine gets. A .blend
shows the build, and may pass where its export fails; the audit says so when given one (the JSON's
"source" is "blend" or "export"). From a build script, blendkit.export.audit_glb(path, **options)
does the same right after export_glb.

Each gate reads PASS, FAIL or SKIP. SKIP is a costly gate not measured on meshes this big: it
doesn't fail the audit, and RESULT names it after "not measured".

gates (name: what fails it):
  units                 scene not metric at unit scale 1
  transforms            an object with rotation, scale != 1 or a negative determinant
  ground_z              lowest point further than 1 mm from z 0; with --pivot top, the
                        highest point (a fixture hung from its mount, hanging down -Z)
  non_manifold          edges with one face (open) or more than two, after welding
  loose                 vertices without edges, edges without faces
  zero_area             faces with (almost) no area
  doubled_verts         vertices welding would merge (not gated for .glb/.gltf input)
  inconsistent_normals  manifold edges whose two faces wind the same way (a flipped face)
  inside_out            closed islands whose normals point inward (negative volume)
  crumbs                islands under 0.1% of the mesh's area (floating bits)
  coplanar_overlaps     faces in one plane that overlap (z-fighting); all objects together;
                        "skipped (N faces)" over 100k
  folds                 edges whose two faces' normals differ by more than --fold-angle
                        (default 150 deg): a face folded back on its neighbour. Edges marked
                        sharp are excused (counted in detail); flipped faces and seam splits
                        are other gates' business and don't count
  self_intersections    faces of one connected island that pass through each other and share
                        no vertex; pairs between separate islands (parts pushed into each
                        other) are counted in detail, not gated; "skipped (N faces)" over 100k
  uv_present            a mesh without a UV map
  uv_overlap            more than 1% of covered texels covered twice (mirrored UVs count)
  uv_outside            UV corners outside 0-1
  texture_coverage      over 0.5% of the base colour texels inside the UV islands near-black
                        (brightest channel under 0.02 as stored) or blank (alpha under 0.004,
                        unless the image's alpha is wired: a cut-out); "n/a" without a base
                        colour image; sampled at up to 1024 texels a side
  texel                 (with --texel) an island's density outside the target +-20%
  empty_slots           an empty material slot, or a mesh with no material
  non_principled        a material whose output isn't fed by a Principled BSDF
  colour_spaces         an image in the wrong colour space: base colour and emission sRGB,
                        everything else (normal, ORM, roughness, metallic, AO) Non-Color
  image_pot             an image side that isn't a power of two
  image_max             (with --texture-max) an image side over the limit
  missing_images        an image node without an image, or its file missing
  backface_culling      a material with backface culling off (Godot then draws both sides)
  weights               (skinned meshes) verts unweighted, over 4 influences, not summing
                        to 1, or weighted to non-deform bones
  budget                (with --budget) total triangles over the budget
  symmetry              (with --symmetric) a vertex whose mirror image about --symmetry-axis = 0
                        (world) lies further than --symmetry-tol (default 0.005 m) from the
                        surface; value is the max, detail the 95th percentile; all objects
                        together, so separate left and right parts count

locations: folds, self_intersections, texture_coverage and symmetry also report up to 5 worst
world-space points (x, y, z in m, kept at least 5% of the asset's diagonal apart). The text lists
them for failing gates under "where"; the JSON has them in every gate's "locations" (empty for
the other gates). blender-cli sheet --focus-from-audit renders close-ups of them.

numbers per object: triangles, vertices, islands, n-gons, custom normals, rotation, scale, UV
maps and islands, texel density min-max (median) px/m at the base colour texture's size.

examples:
  blender-cli audit crate.blend --budget 3000 --texel 512 --texture-max 1024
  blender-cli audit crate.glb --skip uv_overlap --json audit.json
  blender-cli audit chandelier.glb --pivot top   # origin at its ceiling mount
  blender-cli audit robot.glb --symmetric --json audit.json   # left/right parts must match
  blender-cli sheet robot.glb review.png --focus-from-audit audit.json --focus-only`

/** The arguments audit takes, and what its help says of them. */
export const auditArguments: CheckArguments = {
  summary: 'Numeric QA of a game asset in a .blend or .glb.',
  positionals: [{ name: 'file', help: 'the .blend, .glb or .gltf to audit', file: true }],
  options: [
    { name: '--objects', takes: 'many', metavar: 'NAME', help: 'audit only these objects' },
    {
      name: '--budget',
      takes: 'one',
      metavar: 'TRIS',
      type: 'whole',
      help: 'triangle budget for all objects',
    },
    {
      name: '--texel',
      takes: 'one',
      metavar: 'PX_PER_M',
      type: 'number',
      help: 'target texel density',
    },
    {
      name: '--texture-max',
      takes: 'one',
      metavar: 'PX',
      type: 'whole',
      help: 'largest allowed image side',
    },
    {
      name: '--texture-size',
      takes: 'one',
      metavar: 'PX',
      type: 'whole',
      help: "texture size for texel density (default: the base colour image's, else 1024)",
    },
    {
      name: '--fold-angle',
      takes: 'one',
      metavar: 'DEG',
      type: 'number',
      fallback: 150,
      help: 'normal difference that makes an edge a fold (default 150)',
    },
    {
      name: '--symmetric',
      takes: 'flag',
      help: 'gate mirror symmetry (the asset should be left/right symmetric)',
    },
    {
      name: '--symmetry-axis',
      takes: 'one',
      metavar: 'AXIS',
      choices: ['x', 'y'],
      fallback: 'x',
      help: 'mirror about the world plane AXIS = 0 (default x: left/right)',
    },
    {
      name: '--symmetry-tol',
      takes: 'one',
      metavar: 'M',
      type: 'number',
      fallback: 0.005,
      help: "largest distance from a vertex's mirror image to the surface (default 0.005 m)",
    },
    {
      name: '--pivot',
      takes: 'one',
      metavar: 'PIVOT',
      choices: ['bottom', 'top'],
      fallback: 'bottom',
      help: 'the point ground_z holds at z 0: the lowest (bottom, the default) or the highest (top, for a hung fixture)',
    },
    {
      name: '--skip',
      takes: 'many',
      metavar: 'GATE',
      fallback: [],
      help: "gates not to apply (self_intersections, texture_coverage and symmetry aren't measured then)",
    },
    {
      name: '--json',
      takes: 'one',
      metavar: 'OUT',
      help: 'also write the full report as JSON to OUT',
    },
  ],
  notes,
}
