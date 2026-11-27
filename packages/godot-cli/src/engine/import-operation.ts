import { z } from 'zod'

import { define } from '../core/operations.ts'
import { withSpill } from '../output/spill.ts'
import { importProject } from './godot.ts'

define({
  name: 'import',
  description:
    "Import the project headless into a private copy and bring back its .godot cache; never rewrites project.godot. Use it after adding assets or scripts; with an editor open it only checks that editor imported everything, and hands it the sources of each changed post-import script (below) for its next rescan, listing them under postImportScripts with next naming godot-dev editor refresh. Godot reimports a source only when it or its .import params change, never when the post-import script its .import names (import_script/path) does, so import records each such script's hash, the files it preloads included, under .tmp/godot-dev/ after it passes, and reimports every source whose script differs from the recorded one, however it changed (pulled, merged or edited; a script with no record counts as changed), listing each under postImportScripts with the sources it reimported; setup and merge's pull import the same way. The headless import takes a slot of the machine's Godot pool, waiting while none is free. It refuses, with SETUP_REQUIRED, a checkout whose LFS files are still pointers (run setup). Godot rewrites the .import file of a source it fails to import to valid=false and skips that source on every later import, so each attempt starts, and a failed import ends, with every tracked .import file so rewritten put back from the index. An attempt fails on a nonzero exit, a timeout or an engine error in its output, and IMPORT_FAILED names the last attempt's reason, with each attempt's errors and log in its details; the errors Godot logs reimporting a model whose textures are missing, or whose meshes are empty, only warn, listed under warnings. It ends with its spill, also changed: N files and the list (alsoChanged), when Godot changed files in the checkout beyond its .godot cache, such as a new asset's .import or a script's .uid, which the change may need to commit.",
  schema: z.object({}).strict(),
  job: true,
  exclusive: true,
  dev: true,
  handler: (ctx) => withSpill(ctx.ws, [], () => importProject(ctx)),
})
