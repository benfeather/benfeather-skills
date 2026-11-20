// The install tests' projects: temporary checkouts with a chosen copy of the extension, and the
// shipped bytes as godot-dev stamps them.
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

import type {
  ExtensionInstallMode,
  ExtensionOutcome,
  ExtensionScripts,
} from '../../src/mcp-extension/install-mcp-extension.ts'
import { extensionPath } from '../../src/mcp-extension/mcp-extension.ts'

const bundleDir = join(import.meta.dirname, '../../gd/mcp_extension')

/** The script names a bundle script's source preloads. */
export const preloads = (source: string): readonly string[] =>
  [...source.matchAll(/preload\("(?<name>[^"]+)"\)/gu)].flatMap(
    ({ groups }) => groups?.['name'] ?? [],
  )

/** The shipped bundle script `name`'s text. */
export const bundled = (name: string): string => readFileSync(join(bundleDir, name), 'utf8')

/** The shipped main script's text. */
export const shipped = readFileSync(join(bundleDir, basename(extensionPath)), 'utf8')
/** The project path of every shipped script other than the main one. */
export const helperPaths = readdirSync(bundleDir)
  .filter((name) => name.endsWith('.gd') && name !== basename(extensionPath))
  .toSorted()
  .map((name) => join(dirname(extensionPath), name))
/** A frozen pre-trailer release of the main script, which godot-dev must still recognise. */
export const unversioned = readFileSync(
  join(import.meta.dirname, 'fixtures/mcp-extension-unversioned.gd.txt'),
  'utf8',
)

/** Every temporary project and bundle the tests made, for cleanProjects to remove. */
export const roots: string[] = []

const scene = 'res://scene.tscn'
/** A replace_instance call, the tool an editor install checks a newer bundle against. */
export const replaceCall = {
  name: 'godot_dev_editor_replace_instance',
  arguments: { scene, node_path: 'node', new_scene: 'res://target.tscn' },
}
/** A save_scene call bound to replaceCall's replacement. */
export const saveCall = {
  name: 'godot_dev_editor_save_scene',
  arguments: { ...replaceCall.arguments, replacement: 'id' },
}
/** A call to a tool the extension doesn't register. */
export const inspectCall = { name: 'godot_dev_editor_inspect_scene', arguments: {} }
/** The offline add-on install, which keeps a newer or edited copy. */
export const addon = { kind: 'addon', replace: false } as const
/** A file's text, or null when nothing is at the path. */
export const readCopy = (file: string): string | null =>
  existsSync(file) ? readFileSync(file, 'utf8') : null

/**
 * A temporary project, its script's path, and an editor mode that writes scripts as the editor
 * would.
 */
export type Project = {
  readonly root: string
  readonly file: string
  readonly editor: Extract<ExtensionInstallMode, { kind: 'editor' }>
}

/**
 * A temporary project holding the bundle with the given copy of the main script and the shipped
 * helpers as godot-dev installs them, or no bundle folder for null.
 */
export function project(copy: string | null): Project {
  const root = mkdtempSync(join(tmpdir(), 'godot-dev-mcp-extension-'))
  roots.push(root)
  const file = join(root, extensionPath)
  if (copy !== null) {
    mkdirSync(dirname(file), { recursive: true })
    for (const path of helperPaths)
      writeFileSync(join(root, path), stamp(readFileSync(join(bundleDir, basename(path)), 'utf8')))
    writeFileSync(file, copy)
  }
  const editor = {
    kind: 'editor' as const,
    tools: [replaceCall],
    installAndCompile: (scripts: ExtensionScripts) => {
      for (const { path, source } of scripts) {
        const target = join(root, path)
        mkdirSync(dirname(target), { recursive: true })
        writeFileSync(target, source)
      }
      return Promise.resolve()
    },
    refreshExtensions: () => Promise.reject(new Error('Unexpected registry refresh')),
  }
  return { root, file, editor }
}

/** A script as godot-dev installs it, ending in its checksum trailer. */
export function stamp(body: string): string {
  return `${body}# godot-dev-sha256: ${createHash('sha256').update(body).digest('hex')}\n`
}

/** A temporary bundle of the given main script and one helper, and the helper's project path. */
export function bundleWithHelper(main = shipped): { bundle: string; helperPath: string } {
  const bundle = mkdtempSync(join(tmpdir(), 'godot-dev-extension-bundle-'))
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

/** Writes text at path, or nothing for null. */
export function seed(path: string, text: string | null): void {
  if (text !== null) writeFileSync(path, text)
}

/** The editor's extensions_refresh reply listing the given commands. */
export function registryReply(commands: readonly unknown[]): unknown {
  const text = JSON.stringify({ success: true, refreshed: true, commands })
  return [{ name: 'extensions_refresh', result: { content: [{ type: 'text', text }] } }]
}

/** A string property of an input schema. */
export const string = { type: 'string' }
/** The registered replace_instance command, with an optional argument besides the bound ones. */
export const replace = {
  method: 'godot_dev_editor.replace_instance',
  input_schema: {
    type: 'object',
    properties: { scene: string, node_path: string, new_scene: string, optional: string },
    required: ['new_scene', 'scene'],
  },
}

/** The main script's outcome among an install's. */
export const mainOutcome = (outcomes: readonly ExtensionOutcome[]): ExtensionOutcome | undefined =>
  outcomes.find(({ path }) => path === extensionPath)
