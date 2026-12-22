// The export-check check's arguments and help: python/export_check.py does the work.
import type { CheckArguments } from './arguments.ts'

const notes = `Imports the GLB into an empty scene, armatures in their rest pose and no action playing, and
reports what came back: triangles, dimensions (m), ground z and top z (the lowest and highest
points), materials and image sizes, plus facts from the GLB's JSON. Exits 1 when a check fails:
  - triangles over --budget;
  - height (z) more than 1% off --height;
  - lowest point further than 1 mm from z 0 (with --pivot top, the highest point: a fixture
    hung from its mount);
  - a node with scale != 1;
  - a double-sided material (backface culling off: Godot draws both sides);
  - a normal-mapped primitive without tangents.
To compare against the source objects as well, call blendkit.export.check_glb(path, objects)
from the build script, right after export_glb.

examples:
  blender-cli export-check crate.glb --budget 3000 --height 0.9
  blender-cli export-check chandelier.glb --pivot top   # hangs down -Z from its mount`

/** The arguments export-check takes, and what its help says of them. */
export const exportCheckArguments: CheckArguments = {
  summary: 'Re-import a GLB and check it.',
  positionals: [{ name: 'file', help: 'the .glb to check', file: true }],
  options: [
    { name: '--budget', takes: 'one', metavar: 'TRIS', type: 'whole', help: 'triangle budget' },
    {
      name: '--height',
      takes: 'one',
      metavar: 'M',
      type: 'number',
      help: 'expected height in metres',
    },
    {
      name: '--pivot',
      takes: 'one',
      metavar: 'PIVOT',
      choices: ['bottom', 'top'],
      fallback: 'bottom',
      help: 'the point at z 0: the lowest (bottom, the default) or highest (top)',
    },
  ],
  notes,
}
