// Bundles godot-cli for its package: each of src/entry-point.ts's entry points to the same path
// under dist/, for Bun. The code they share splits into chunks, so a project's extension and a
// shipped one, each loaded by path, reach the CLI's own registry rather than a copy of it. Beside
// the modules a project's extension imports go their declarations, so the project type-checks it.
import { rmSync } from 'node:fs'
import { basename, join } from 'node:path'

import { build, type Plugin } from 'rolldown'
import { dts } from 'rolldown-plugin-dts'

import { entryPoints, type EntryPoint } from './src/entry-point.ts'

/** The entry points the godot-cli link in a project re-exports, plain or staged. */
const typedEntryPoints = ['extension', 'core/staged-definitions'] as const satisfies EntryPoint[]

/** What the bundle leaves to the installed package: zod, which the declarations name too. */
const external = ['zod']

const src = join(import.meta.dirname, 'src')
const dist = join(import.meta.dirname, 'dist')
const declarations = join(import.meta.dirname, '.tmp', 'declarations')

/** Engine-runtime is private, so its emitted declarations are inlined rather than imported. */
const engineRuntime: Plugin = {
  name: 'engine-runtime-declarations',
  resolveId: {
    order: 'pre',
    handler: (id) =>
      id === '@benfeather-skills/engine-runtime'
        ? join(declarations, 'engine-runtime', 'src', 'index.d.ts')
        : null,
  },
}

/** Emits the typed entry points' declarations with tsc, then bundles them into dist/. */
async function bundleDeclarations(): Promise<void> {
  rmSync(declarations, { recursive: true, force: true })
  const tsc = Bun.spawnSync(['tsc', '-p', 'tsconfig.declarations.json'], {
    cwd: import.meta.dirname,
    stdout: 'inherit',
    stderr: 'inherit',
  })
  if (tsc.exitCode !== 0) throw new Error(`tsc exited ${tsc.exitCode} emitting declarations.`)
  const emitted = join(declarations, basename(import.meta.dirname), 'src')
  await build({
    input: Object.fromEntries(
      typedEntryPoints.map((entry) => [entry, join(emitted, `${entry}.d.ts`)]),
    ),
    cwd: import.meta.dirname,
    external,
    plugins: [engineRuntime, dts({ dtsOnly: true, generator: 'oxc', tsconfig: false })],
    output: { dir: dist },
  })
}

// Chunks are named by hash, so a build over an old one would leave the old chunks behind.
rmSync(dist, { recursive: true, force: true })
await Bun.build({
  entrypoints: entryPoints.map((entry) => join(src, `${entry}.ts`)),
  root: src,
  outdir: dist,
  target: 'bun',
  splitting: true,
  external,
})
await bundleDeclarations()
