// The files godot-cli runs from: its CLI, the modules a project's extensions load, and each worker
// it starts in a process of its own. In the workspace they are src/'s `.ts` files; installed, the
// bundles build.ts makes of them in dist/, at the same paths.
import { existsSync } from 'node:fs'
import { dirname, extname, join, relative } from 'node:path'

/** Every entry point, by its path under src/ without the extension. build.ts bundles each. */
export const entryPoints = [
  'cli',
  'extension',
  'core/staged-definitions',
  'extensions/merge/index',
  'workers/job',
  'workers/mcp',
  'workers/process',
  'workers/scenario',
] as const

/** A file godot-cli runs from. */
export type EntryPoint = (typeof entryPoints)[number]

/**
 * The nearest folder at or above `folder` that holds a package.json.
 *
 * @param folder - The folder.
 * @returns The nearest folder at or above `folder` that holds a package.json.
 * @throws Error when no folder up to the root holds one.
 */
export function packageFolder(folder: string): string {
  if (existsSync(join(folder, 'package.json'))) return folder
  const parent = dirname(folder)
  if (parent === folder) throw new Error(`No package.json holds ${folder}.`)
  return packageFolder(parent)
}

/** The godot-cli package: its code, its Godot helpers in gd/ and its schema, wherever installed. */
export const toolRoot = packageFolder(import.meta.dirname)

/** The folder of the code running now: src/ in the workspace, dist/ in the built package. */
const codeRoot = join(toolRoot, relative(toolRoot, import.meta.dirname).replace(/[\\/].*/su, ''))

/**
 * The file `entry` runs from, in the code running now and with its extension.
 * @param entry - The entry.
 * @returns The file `entry` runs from, in the code running now and with its extension.
 */
export const entryPointPath = (entry: EntryPoint): string =>
  join(codeRoot, `${entry}${extname(import.meta.filename)}`)
