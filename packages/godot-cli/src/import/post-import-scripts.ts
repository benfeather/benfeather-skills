// Post-import scripts: an EditorScenePostImport a .import file names in import_script/path. Godot
// keys a reimport on the source and its .import params, never the script's contents, so godot-dev
// records each script's hash at an import and reimports the sources whose script changed since,
// however it changed (pulled, merged or edited in place).
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { files, type Workspace } from 'dev-runtime'
import { z } from 'zod'

import { hiddenFromImport } from '../change/place.ts'
import { stateFolder } from '../core/context.ts'

/** A post-import script whose contents differ from its last import's, and the sources using it. */
export type ScriptChange = {
  /** The script, as the .import files name it (res://...). */
  readonly script: string
  /** The sources whose .import files name it, by their path in the checkout. */
  readonly sources: readonly string[]
}

const record = z.record(z.string(), z.string())

/** Where a checkout keeps each post-import script's hash at its last import. */
const recordPath = (root: string): string => join(stateFolder(root), 'post-import-scripts.json')

/** Each post-import script the checkout's .import files name, with the sources naming it. */
function scriptUsers(ws: Workspace): Map<string, string[]> {
  const memo = new Map<string, boolean>()
  const users = new Map<string, string[]>()
  for (const path of files(ws)) {
    if (!path.endsWith('.import') || hiddenFromImport(ws, path, memo)) continue
    const text = readFileSync(join(ws.root, path), 'utf8')
    const script = /^import_script\/path="(res:\/\/[^"]+)"/mu.exec(text)?.[1]
    if (script === undefined) continue
    users.set(script, [...(users.get(script) ?? []), path.slice(0, -'.import'.length)])
  }
  return users
}

/** The script's sha256, or 'missing' when the checkout lacks it. */
function hashOf(root: string, script: string): string {
  const file = join(root, script.slice('res://'.length))
  if (!existsSync(file)) return 'missing'
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

/** The hashes recorded at a checkout's last import; none when it has no readable record. */
function recorded(root: string): Readonly<Record<string, string>> {
  try {
    return record.parse(JSON.parse(readFileSync(recordPath(root), 'utf8')))
  } catch {
    return {}
  }
}

/**
 * The post-import scripts whose contents differ from those the cache was imported with, each with
 * the sources that use it. A script with no recorded hash counts as changed: nothing says which
 * version the cache holds.
 *
 * @param ws - The checkout to import.
 * @param recordRoot - The checkout whose import made the cache, and so holds its record: this one,
 *   or the checkout a seeded cache came from.
 * @returns Each changed script, in the order the .import files first name it.
 */
export function changedPostImportScripts(
  ws: Workspace,
  recordRoot: string = ws.root,
): ScriptChange[] {
  const hashes = recorded(recordRoot)
  return [...scriptUsers(ws)]
    .filter(([script]) => hashes[script] !== hashOf(ws.root, script))
    .map(([script, sources]) => ({ script, sources }))
}

/**
 * Records the hash of each post-import script the checkout's .import files name, after an import
 * has brought the cache in step with them.
 *
 * @param ws - The checkout just imported.
 */
export function recordPostImportScripts(ws: Workspace): void {
  const hashes = Object.fromEntries(
    [...scriptUsers(ws).keys()].map((script) => [script, hashOf(ws.root, script)]),
  )
  const path = recordPath(ws.root)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify(hashes, null, 2)}\n`)
}
