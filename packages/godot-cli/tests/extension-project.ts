// The install tests' projects: temporary checkouts with a chosen copy of the extension, and the
// shipped bytes as godot-dev stamps them.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'

import type {
  ExtensionInstallMode,
  ExtensionScripts,
} from '../src/operations/install-mcp-extension.ts'
import { extensionPath } from '../src/operations/mcp-extension.ts'

export const shipped = readFileSync(
  join(import.meta.dirname, '../gd/mcp_extension', basename(extensionPath)),
  'utf8',
)
export const unversioned = readFileSync(
  join(import.meta.dirname, 'fixtures/mcp-extension-unversioned.gd.txt'),
  'utf8',
)

export const roots: string[] = []

const scene = 'res://scene.tscn'
export const replaceCall = {
  name: 'godot_dev_editor_replace_instance',
  arguments: { scene, node_path: 'node', new_scene: 'res://target.tscn' },
}
export const saveCall = {
  name: 'godot_dev_editor_save_scene',
  arguments: { ...replaceCall.arguments, replacement: 'id' },
}
export const inspectCall = { name: 'godot_dev_editor_inspect_scene', arguments: {} }
export const addon = { kind: 'addon', replace: false } as const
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

export function project(copy: string | null): Project {
  const root = mkdtempSync(join(tmpdir(), 'godot-dev-mcp-extension-'))
  roots.push(root)
  const file = join(root, extensionPath)
  if (copy !== null) {
    mkdirSync(dirname(file), { recursive: true })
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

export function stamp(body: string): string {
  return `${body}# godot-dev-sha256: ${createHash('sha256').update(body).digest('hex')}\n`
}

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

export function registryReply(commands: readonly unknown[]): unknown {
  const text = JSON.stringify({ success: true, refreshed: true, commands })
  return [{ name: 'extensions_refresh', result: { content: [{ type: 'text', text }] } }]
}

export const string = { type: 'string' }
export const replace = {
  method: 'godot_dev_editor.replace_instance',
  input_schema: {
    type: 'object',
    properties: { scene: string, node_path: string, new_scene: string, optional: string },
    required: ['new_scene', 'scene'],
  },
}
