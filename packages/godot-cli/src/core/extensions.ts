import {
  existsSync,
  lstatSync,
  mkdirSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { ToolError, type Workspace } from '@benfeather-skills/engine-runtime'

import { config, toolRoot } from './config.ts'
import { localPath } from './context.ts'

// An extension godot-cli ships: `godot-cli/<name>` loads src/extensions/<name>/index.ts.
const bundledPrefix = 'godot-cli/'

/** The file an extension entry names: a bundled extension, or a module in the project. */
function extensionPath(ws: Workspace, entry: string): string {
  if (!entry.startsWith(bundledPrefix)) return localPath(ws, entry, true)
  const name = entry.slice(bundledPrefix.length)
  const path = join(toolRoot, 'src', 'extensions', name, 'index.ts')
  if (!/^[a-z][a-z-]*$/u.test(name) || !existsSync(path))
    throw new ToolError(
      'UNKNOWN_EXTENSION',
      `godot-cli ships no extension ${entry}. Its extensions are under ${join(toolRoot, 'src', 'extensions')}.`,
    )
  return path
}

/**
 * Links node_modules/godot-cli in the project to this install, so a project extension's `import {
 * define } from 'godot-cli'` reaches the running tool, and its type-check finds the types. Leaves a
 * real package there alone.
 */
function linkTool(ws: Workspace, staged: boolean): void {
  const modules = join(ws.root, 'node_modules')
  const link = join(modules, 'godot-cli')
  const stat = lstatSync(link, { throwIfNoEntry: false })
  if (stat !== undefined) {
    if (!stat.isSymbolicLink() || readlinkSync(link) === toolRoot) return
    // Vitest's transforms can still refer to the old build when the lockfile is unchanged.
    rmSync(join(modules, '.vitest-cache'), { recursive: true, force: true })
    rmSync(link)
  }
  mkdirSync(modules, { recursive: true })
  if (staged) {
    // Import the running toolkit's registry without giving tools a writable link back to it.
    mkdirSync(link)
    writeFileSync(
      join(link, 'package.json'),
      JSON.stringify({ type: 'module', exports: './index.ts' }),
    )
    // Absolute paths, not file:// URLs: the project's tsc and type-aware lint resolve only paths.
    const entry = join(toolRoot, 'src/extension.ts')
    const bindings = join(import.meta.dirname, 'staged-definitions.ts')
    writeFileSync(
      join(link, 'index.ts'),
      `export * from ${JSON.stringify(entry)}
import { stagedDefinitions } from ${JSON.stringify(bindings)}
export const { define, defineVerifyStep } = stagedDefinitions(${JSON.stringify(ws.root)})
`,
    )
  } else symlinkSync(toolRoot, link)
  forgetFolder(ws.root)
}

/**
 * Makes Bun read the folder afresh. Its resolver caches what a folder holds when it first looks,
 * and it looks at the working directory at startup, so a node_modules made after that stays unseen
 * and `godot-cli` resolves up the tree, to a parent checkout's link to an older build (#374). Bun
 * drops a folder's entry when a resolve finds nothing there. An absolute path misses without the
 * npm lookup a missing package name could set off.
 */
function forgetFolder(folder: string): void {
  try {
    Bun.resolveSync(join(folder, '.godot-cli-no-such-module'), folder)
  } catch {
    /* Missing by design. */
  }
}

const loaded = new Map<string, Promise<unknown>>()

/** Imports the extensions godot-cli.json lists, once each, so their operations are defined. */
export async function loadExtensions(
  ws: Workspace,
  { staged = false, bundledOnly = false } = {},
): Promise<void> {
  const entries = config(ws).extensions.filter((entry) => {
    const bundled = entry.startsWith(bundledPrefix)
    return bundled ? !staged : !bundledOnly
  })
  if (entries.some((entry) => !entry.startsWith(bundledPrefix))) linkTool(ws, staged)
  for (const entry of entries) {
    const path = extensionPath(ws, entry)
    let pending = loaded.get(path)
    if (!pending) {
      pending = import(pathToFileURL(path).href)
      if (!staged) loaded.set(path, pending)
    }
    await pending
  }
}
