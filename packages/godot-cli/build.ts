// Bundles godot-cli for its package: each of src/entry-point.ts's entry points to the same path
// under dist/, for Bun. The code they share splits into chunks, so a project's extension and a
// shipped one, each loaded by path, reach the CLI's own registry rather than a copy of it.
import { rmSync } from 'node:fs'
import { join } from 'node:path'

import { entryPoints } from './src/entry-point.ts'

const src = join(import.meta.dirname, 'src')
const dist = join(import.meta.dirname, 'dist')

// Chunks are named by hash, so a build over an old one would leave the old chunks behind.
rmSync(dist, { recursive: true, force: true })
await Bun.build({
  entrypoints: entryPoints.map((entry) => join(src, `${entry}.ts`)),
  root: src,
  outdir: dist,
  target: 'bun',
  splitting: true,
})
