// Post-import scripts: an EditorScenePostImport a .import file names in import_script/path. Godot
// keys a reimport on the source and its .import params, never the script's contents, so godot-dev
// records each script's hash, its preloads' included, and reimports the sources whose script changed
// since, however it changed (pulled, merged or edited in place). A hash is planned before an import
// and recorded only once that import wrote each of the script's sources valid output of its own.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { files, type Workspace } from 'dev-runtime'
import { z } from 'zod'

import { hiddenFromImport } from '../change/place.ts'
import { stateFolder } from '../core/context.ts'
import { preloadClosure } from './script-preloads.ts'

/**
 * A post-import script, the sources using it, and its hash when planned: an import that leaves each
 * source valid output records that hash, never one taken later, so a change made meanwhile stays
 * pending.
 */
export type ScriptChange = {
  /** The script, as the .import files name it (res://...). */
  readonly script: string
  /** The sources whose .import files name it, by their path in the checkout. */
  readonly sources: readonly string[]
  /** The hash of the script and its preloads when planned (hashOf). */
  readonly hash: string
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

/**
 * The sha256 of the script and, by path, each file it preloads (preloadClosure), so editing a
 * helper it preloads changes it too; 'missing' when the checkout lacks the script.
 */
function hashOf(ws: Workspace, script: string): string {
  const file = join(ws.root, script.slice('res://'.length))
  if (!existsSync(file)) return 'missing'
  const hash = createHash('sha256').update(readFileSync(file))
  for (const path of preloadClosure(ws, script))
    hash.update(`\0${path}\0`).update(readFileSync(join(ws.root, path.slice('res://'.length))))
  return hash.digest('hex')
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
 * Every post-import script the checkout's .import files name, with the sources using it and its
 * hash now, in the order the .import files first name it.
 *
 * @param ws - The checkout to import.
 */
export function postImportScripts(ws: Workspace): ScriptChange[] {
  return [...scriptUsers(ws)].map(([script, sources]) => ({
    script,
    sources,
    hash: hashOf(ws, script),
  }))
}

/**
 * The post-import scripts whose contents differ from those the cache was imported with, each with
 * the sources that use it. A script with no recorded hash counts as changed: nothing says which
 * version the cache holds.
 *
 * @param ws - The checkout to import.
 * @param recordRoot - The checkout whose import made the cache, and so holds its record: this one,
 *   or the checkout a seeded cache came from.
 * @param scripts - The checkout's scripts, when the caller has hashed them (postImportScripts).
 * @returns Each changed script, in the order the .import files first name it.
 */
export function changedPostImportScripts(
  ws: Workspace,
  recordRoot: string = ws.root,
  scripts: readonly ScriptChange[] = postImportScripts(ws),
): ScriptChange[] {
  const hashes = recorded(recordRoot)
  return scripts.filter(({ script, hash }) => hashes[script] !== hash)
}

/** The scripts an import may record, as planned before it ran. */
export type ScriptRecordPlan = {
  /** Every post-import script with its hash at planning. */
  readonly planned: readonly ScriptChange[]
  /**
   * The planned scripts this import reimports, whose hashes it records only on fresh valid output
   * of each source; the rest are unchanged against the cache's record, which carries over.
   */
  readonly recording: readonly ScriptChange[]
}

/**
 * Records each recording script's planned hash whose sources the import just run gave fresh valid
 * output (`fresh`), and carries over each unchanged script's, keeping every other record as it
 * was.
 *
 * @param ws - The checkout just imported.
 * @param plan - The scripts as planned before the import.
 * @param fresh - Whether the import wrote a source valid output of its own (freshImport).
 * @returns The scripts recorded, and those left pending, a source of each without fresh output.
 */
export function commitPostImportScripts(
  ws: Workspace,
  plan: ScriptRecordPlan,
  fresh: (source: string) => boolean,
): { readonly committed: readonly string[]; readonly pending: readonly ScriptChange[] } {
  const valid = plan.recording.filter(({ sources }) => sources.every((source) => fresh(source)))
  const unchanged = plan.planned.filter((change) => !plan.recording.includes(change))
  const hashes = { ...recorded(ws.root) }
  for (const { script, hash } of [...unchanged, ...valid]) hashes[script] = hash
  const path = recordPath(ws.root)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify(hashes, null, 2)}\n`)
  return {
    committed: valid.map(({ script }) => script),
    pending: plan.recording.filter((change) => !valid.includes(change)),
  }
}

/**
 * The fix for a changed post-import script while an editor owns the import cache. godot-dev records
 * a script only after its own headless import, since it can't tell which version of the script and
 * its preloads the editor ran (an editor may keep an old one cached).
 */
export const editorPostImportFix =
  "Close the editor and run godot-dev import, which reimports their sources and records the scripts. Reimporting them in the editor (the Import dock's Reimport) updates its cache meanwhile, but godot-dev keeps naming them until its own import, as it can't tell which version of the script the editor ran."

/** The post-import scripts an import left pending and the fix, or nothing when none is. */
export type PendingReport =
  | Record<string, never>
  | { readonly pendingPostImportScripts: readonly string[]; readonly next: string }

/**
 * A report of the scripts an import left pending, naming each and the fix.
 *
 * @param pending - The scripts left pending (commitPostImportScripts).
 * @param next - What fixes them.
 */
export function pendingReport(pending: readonly ScriptChange[], next: string): PendingReport {
  return pending.length === 0
    ? {}
    : { pendingPostImportScripts: pending.map(({ script }) => script), next }
}
