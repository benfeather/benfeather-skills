import { existsSync, lstatSync, mkdirSync, readlinkSync, rmSync, symlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { ToolError, type Workspace } from 'dev-runtime'

import { config, toolRoot } from './config.ts'
import { localPath } from './context.ts'

// An extension godot-dev ships: `godot-dev/<name>` loads src/extensions/<name>/index.ts.
const bundledPrefix = 'godot-dev/'

/** The file an extension entry names: a bundled extension, or a module in the project. */
export function extensionPath(ws: Workspace, entry: string): string {
  if (!entry.startsWith(bundledPrefix)) return localPath(ws, entry, true)
  const name = entry.slice(bundledPrefix.length)
  const path = join(toolRoot, 'src', 'extensions', name, 'index.ts')
  if (!/^[a-z][a-z-]*$/u.test(name) || !existsSync(path))
    throw new ToolError(
      'UNKNOWN_EXTENSION',
      `godot-dev ships no extension ${entry}. Its extensions are under ${join(toolRoot, 'src', 'extensions')}.`,
    )
  return path
}

/**
 * Links node_modules/godot-dev in the project to this install, so a project extension's `import {
 * define } from 'godot-dev'` reaches the running tool, and its type-check finds the types. Leaves a
 * real package there alone.
 */
export function linkTool(ws: Workspace): void {
  const link = join(ws.root, 'node_modules', 'godot-dev')
  try {
    const stat = lstatSync(link)
    if (!stat.isSymbolicLink() || readlinkSync(link) === toolRoot) return
    rmSync(link)
  } catch {
    /* No link yet. */
  }
  mkdirSync(dirname(link), { recursive: true })
  symlinkSync(toolRoot, link)
}

const loaded = new Map<string, Promise<unknown>>()

/** Imports the extensions godot-dev.json lists, once each, so their operations are defined. */
export async function loadExtensions(ws: Workspace): Promise<void> {
  const entries = config(ws).extensions
  if (entries.some((entry) => !entry.startsWith(bundledPrefix))) linkTool(ws)
  for (const entry of entries) {
    const path = extensionPath(ws, entry)
    let pending = loaded.get(path)
    if (!pending) {
      pending = import(pathToFileURL(path).href)
      loaded.set(path, pending)
    }
    await pending
  }
}
