// The inspect check's arguments and help: python/inspect_scene.py does the work.
import type { CheckArguments } from './arguments.ts'

const notes = `Prints what a file holds, one line per object: type, collection, dimensions (m), triangle count
(after modifiers), modifiers and materials. It lists each animated object's active action
and NLA tracks and strips, then the scene's units and images. Hidden objects, the SRC
collection and bones' custom shapes are marked, and the last two are left out of the triangle
total. Read-only: nothing is saved except the optional JSON report.

examples:
  blender-cli inspect crate.blend
  blender-cli inspect tripo_raw.glb --json crate.json`

/** The arguments inspect takes, and what its help says of them. */
export const inspectArguments: CheckArguments = {
  summary: 'Summarise a .blend, .glb, .gltf, .fbx or .obj scene.',
  positionals: [{ name: 'file', help: 'the .blend or model file to read', file: true }],
  options: [
    { name: '--json', takes: 'one', metavar: 'OUT', help: 'also write the summary as JSON to OUT' },
  ],
  notes,
}
