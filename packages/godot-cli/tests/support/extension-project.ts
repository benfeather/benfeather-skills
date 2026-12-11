// The install tests' projects: temporary checkouts with a chosen copy of the extension, and the
// shipped bytes as godot-cli stamps them.
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'

import type { ExtensionOutcome } from '../../src/mcp-extension/install-mcp-extension.ts'
import { extensionPath } from '../../src/mcp-extension/mcp-extension.ts'

const bundleDir = join(import.meta.dirname, '../../gd/mcp_extension')

/**
 * The script names a bundle script's source preloads.
 * @param source - The source.
 * @returns The script names a bundle script's source preloads.
 */
export const preloads = (source: string): readonly string[] =>
  [...source.matchAll(/preload\("(?<name>[^"]+)"\)/gu)].flatMap(
    ({ groups }) => groups?.['name'] ?? [],
  )

/** The shipped main script's text. */
export const shipped = readFileSync(join(bundleDir, basename(extensionPath)), 'utf8')
/** The project path of every shipped script other than the main one. */
export const helperPaths = readdirSync(bundleDir)
  .filter((name) => name.endsWith('.gd') && name !== basename(extensionPath))
  .toSorted()
  .map((name) => join(dirname(extensionPath), name))
/** The shipped main script's VERSION. */
export const shippedVersion = Number(/^const VERSION := (\d+)$/mu.exec(shipped)?.[1])

/**
 * The shipped main script with its VERSION set to the one given.
 * @param version - The version.
 * @returns The shipped main script with its VERSION set to the one given.
 */
export const withVersion = (version: number): string =>
  shipped.replace(/^const VERSION := \d+$/mu, `const VERSION := ${version}`)

/** Every temporary project and bundle the tests made, for cleanProjects to remove. */
export const roots: string[] = []

/** A clear_property call, a tool an editor route checks a newer bundle against. */
export const clearCall = {
  name: 'godot_cli_editor_clear_property',
  arguments: { node_path: 'node', property: 'texture' },
}
/** A call to a tool the extension doesn't register. */
export const inspectCall = { name: 'godot_cli_editor_inspect_scene', arguments: {} }
/** The offline add-on install, which keeps a newer or edited copy. */
export const addon = { replace: false } as const
/**
 * A file's text, or null when nothing is at the path.
 * @param file - The file.
 * @returns A file's text, or null when nothing is at the path.
 */
export const readCopy = (file: string): string | null =>
  existsSync(file) ? readFileSync(file, 'utf8') : null

/** A temporary project and its main script's path. */
export type Project = {
  readonly root: string
  readonly file: string
}

/**
 * A temporary project holding the bundle with the given copy of the main script and the shipped
 * helpers as godot-cli installs them, or no bundle folder for null.
 * @param copy - The copy.
 * @returns A temporary project holding the bundle with the given copy of the main script and the
 *   shipped helpers as godot-cli installs them, or no bundle folder for null.
 */
export function project(copy: string | null): Project {
  const root = mkdtempSync(join(tmpdir(), 'godot-cli-mcp-extension-'))
  roots.push(root)
  // A Godot project, so a context can be made in it.
  writeFileSync(join(root, 'project.godot'), '')
  const file = join(root, extensionPath)
  if (copy !== null) {
    mkdirSync(dirname(file), { recursive: true })
    for (const path of helperPaths)
      writeFileSync(join(root, path), stamp(readFileSync(join(bundleDir, basename(path)), 'utf8')))
    writeFileSync(file, copy)
  }
  return { root, file }
}

/**
 * A script as godot-cli installs it, ending in its checksum trailer.
 * @param body - The body.
 * @returns A script as godot-cli installs it, ending in its checksum trailer.
 */
export function stamp(body: string): string {
  return `${body}# godot-cli-sha256: ${createHash('sha256').update(body).digest('hex')}\n`
}

/**
 * A temporary bundle of the given main script and one helper, and the helper's project path.
 * @param main - The main.
 * @returns A temporary bundle of the given main script and one helper, and the helper's project
 *   path.
 */
export function bundleWithHelper(main = shipped): { bundle: string; helperPath: string } {
  const bundle = mkdtempSync(join(tmpdir(), 'godot-cli-extension-bundle-'))
  roots.push(bundle)
  const helperName = 'helper.gd'
  writeFileSync(join(bundle, basename(extensionPath)), main)
  writeFileSync(join(bundle, helperName), 'extends RefCounted\n')
  return { bundle, helperPath: join(dirname(extensionPath), helperName) }
}

/** Removes every project and bundle the tests made; register it with afterEach. */
export function cleanProjects(): void {
  for (const root of roots.splice(0)) rmSync(root, { force: true, recursive: true })
}

/**
 * Writes text at path, or nothing for null.
 * @param path - The path.
 * @param text - The text.
 */
export function seed(path: string, text: string | null): void {
  if (text !== null) writeFileSync(path, text)
}

/**
 * The editor's extensions_refresh reply listing the given commands.
 * @param commands - The commands.
 * @returns The editor's extensions_refresh reply listing the given commands.
 */
export function registryReply(commands: readonly unknown[]): unknown {
  const text = JSON.stringify({ success: true, refreshed: true, commands })
  return [{ name: 'extensions_refresh', result: { content: [{ type: 'text', text }] } }]
}

/** A string property of an input schema. */
const string = { type: 'string' }
/** The registered clear_property command, with an optional argument besides the sent ones. */
export const clear = {
  method: 'godot_cli_editor.clear_property',
  input_schema: {
    type: 'object',
    properties: { node_path: string, property: string, optional: string },
    required: ['property', 'node_path'],
  },
}

/**
 * The main script's outcome among an install's.
 * @param outcomes - The outcomes.
 * @returns The main script's outcome among an install's.
 */
export const mainOutcome = (outcomes: readonly ExtensionOutcome[]): ExtensionOutcome | undefined =>
  outcomes.find(({ path }) => path === extensionPath)
