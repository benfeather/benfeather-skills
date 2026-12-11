import { lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { ToolError, type Workspace } from '@benfeather-skills/engine-runtime'

import { entryPointPath, entryPoints } from '../entry-point.ts'
import { config } from './config.ts'
import { localPath } from './context.ts'

// An extension godot-cli ships: `godot-cli/<name>` loads its extensions/<name>/index entry point.
const bundledPrefix = 'godot-cli/'

/** The extensions godot-cli ships, by the name a project's godot-cli.json lists. */
const shipped = entryPoints.flatMap((entry) => {
  const name = /^extensions\/([a-z-]+)\/index$/u.exec(entry)?.[1]
  return name === undefined ? [] : [{ name: `${bundledPrefix}${name}`, entry }]
})

/**
 * The file an extension entry names: a bundled extension, or a module in the project.
 * @param ws - The checkout.
 * @param entry - The entry.
 * @returns The file an extension entry names.
 */
function extensionPath(ws: Workspace, entry: string): string {
  if (!entry.startsWith(bundledPrefix)) return localPath(ws, entry, true)
  const extension = shipped.find((candidate) => candidate.name === entry)
  if (extension === undefined)
    throw new ToolError(
      'UNKNOWN_EXTENSION',
      `godot-cli ships no extension ${entry}. It ships ${shipped.map(({ name }) => name).join(', ')}.`,
    )
  return entryPointPath(extension.entry)
}

/** The package.json of the godot-cli link: no npm package has this name. */
const linkManifest = JSON.stringify({
  name: 'godot-cli-link',
  private: true,
  type: 'module',
  exports: './index.ts',
})

/**
 * Whether `link`, a project's node_modules/godot-cli, is godot-cli's link to a tool: one it wrote,
 * or the symlink an older godot-cli made. False for a real package there, or nothing.
 * @param link - The link.
 * @returns Whether `link`, a project's node_modules/godot-cli, is godot-cli's link to a tool.
 */
export function isToolLink(link: string): boolean {
  const stat = lstatSync(link, { throwIfNoEntry: false })
  if (stat === undefined) return false
  if (stat.isSymbolicLink()) return true
  return readText(join(link, 'package.json')) === linkManifest
}

/**
 * A file's text, or '' when there is none.
 * @param path - The path.
 * @returns A file's text, or '' when there is none.
 */
function readText(path: string): string {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return ''
  }
}

/**
 * The godot-cli link's module: the running tool's extension entry point, by absolute path (the
 * project's tsc and type-aware lint resolve only paths, not file:// URLs). A staged load binds
 * define and defineVerifyStep to the staged tree, without giving tools a writable link back to the
 * running tool's registry.
 * @param ws - The checkout.
 * @param staged - Whether it is staged.
 * @returns The godot-cli link's module.
 */
function linkModule(ws: Workspace, staged: boolean): string {
  const entry = `export * from ${JSON.stringify(entryPointPath('extension'))}\n`
  if (!staged) return entry
  const bindings = JSON.stringify(entryPointPath('core/staged-definitions'))
  return `${entry}import { stagedDefinitions } from ${bindings}
export const { define, defineVerifyStep } = stagedDefinitions(${JSON.stringify(ws.root)})
`
}

/**
 * Links node_modules/godot-cli in the project to the running tool, so a project extension's `import
 * { define } from 'godot-cli'` reaches its registry, and its type-check finds the types. The link
 * is a package re-exporting the tool's own entry point, which the tool's package.json can't name:
 * src/ in the workspace, dist/ installed. Leaves a real package there alone.
 * @param ws - The checkout.
 * @param staged - Whether it is staged.
 */
function linkTool(ws: Workspace, staged: boolean): void {
  const modules = join(ws.root, 'node_modules')
  const link = join(modules, 'godot-cli')
  const module = linkModule(ws, staged)
  if (lstatSync(link, { throwIfNoEntry: false }) !== undefined) {
    if (!isToolLink(link) || readText(join(link, 'index.ts')) === module) return
    // Vitest's transforms can still refer to the old build when the lockfile is unchanged.
    rmSync(join(modules, '.vitest-cache'), { recursive: true, force: true })
    rmSync(link, { recursive: true, force: true })
  }
  mkdirSync(link, { recursive: true })
  writeFileSync(join(link, 'package.json'), linkManifest)
  writeFileSync(join(link, 'index.ts'), module)
  forgetFolder(ws.root)
}

/**
 * Makes Bun read the folder afresh. Its resolver caches what a folder holds when it first looks,
 * and it looks at the working directory at startup, so a node_modules made after that stays unseen
 * and `godot-cli` resolves up the tree, to a parent checkout's link to an older build (#374). Bun
 * drops a folder's entry when a resolve finds nothing there. An absolute path misses without the
 * npm lookup a missing package name could set off.
 * @param folder - The folder.
 */
function forgetFolder(folder: string): void {
  try {
    Bun.resolveSync(join(folder, '.godot-cli-no-such-module'), folder)
  } catch {
    /* Missing by design. */
  }
}

const loaded = new Map<string, Promise<unknown>>()

/**
 * Imports the extensions godot-cli.json lists, once each, so their operations are defined.
 * @param ws - The checkout.
 * @param options - Its options.
 * @param options.staged - The staged tree.
 * @param options.bundledOnly - The bundled only.
 */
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
    // oxlint-disable-next-line eslint/no-await-in-loop -- extensions load in the profile's order
    await pending
  }
}
