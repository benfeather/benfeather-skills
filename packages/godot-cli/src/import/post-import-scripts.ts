// Post-import scripts: an EditorScenePostImport a .import file names in import_script/path. Godot
// keys a reimport on the source and its .import params, never the script's contents, so godot-cli
// records a hash of each script's own bytes. It records a hash only after an import writes fresh
// output for every source. Files the script preloads or loads are not tracked.
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { files, type Workspace } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { hiddenFromImport } from '../change/place.ts'
import { stateFolder } from '../core/context.ts'

/** A post-import script and the sources that must be reimported when it changes. */
export type ScriptChange = {
  /** The script, as the .import files name it (res://...). */
  readonly script: string
  /** The sources whose .import files name it, by their path in the checkout. */
  readonly sources: readonly string[]
}

const resourcePath = z.string().refine(
  (path) =>
    path.startsWith('res://') &&
    path
      .slice('res://'.length)
      .split('/')
      .every((part) => part !== '' && part !== '.' && part !== '..'),
)
const record = z.record(resourcePath, z.string())

/**
 * Where a checkout keeps each post-import script's hash at its last import.
 * @param root - The root folder.
 * @returns Where a checkout keeps each post-import script's hash at its last import.
 */
const recordPath = (root: string): string => join(stateFolder(root), 'post-import-scripts.json')

/**
 * Each post-import script the checkout's .import files name, with the sources naming it.
 * @param ws - The checkout.
 * @param paths - The checkout's files.
 * @returns Each post-import script the checkout's .import files name, with the sources naming it.
 */
function scriptUsers(ws: Workspace, paths: readonly string[]): Map<string, string[]> {
  const memo = new Map<string, boolean>()
  const users = new Map<string, string[]>()
  for (const path of paths) {
    if (!path.endsWith('.import') || hiddenFromImport(ws, path, memo)) continue
    const text = readFileSync(join(ws.root, path), 'utf8')
    const parsed = resourcePath.safeParse(
      /^import_script\/path="(res:\/\/[^"]+)"/mu.exec(text)?.[1],
    )
    if (!parsed.success) continue
    const script = parsed.data
    users.set(script, [...(users.get(script) ?? []), path.slice(0, -'.import'.length)])
  }
  return users
}

/**
 * The hash of a script's bytes, or undefined when it is missing, which keeps it changed.
 * @param root - The root folder.
 * @param script - The script.
 * @returns The hash of a script's bytes, or undefined when it is missing, which keeps it changed.
 */
function hashOf(root: string, script: string): string | undefined {
  try {
    return createHash('sha256')
      .update(readFileSync(join(root, script.slice('res://'.length))))
      .digest('hex')
  } catch {
    return undefined
  }
}

/**
 * The last import's hashes. An unreadable or older-format record counts every script changed.
 * @param root - The root folder.
 * @returns The last import's hashes.
 */
function recorded(root: string): Readonly<Record<string, string>> {
  try {
    return record.parse(JSON.parse(readFileSync(recordPath(root), 'utf8')))
  } catch {
    return {}
  }
}

/**
 * The hashes to carry from the cache's checkout, the scripts to reimport, and each one's hash as
 * planned, which an import records so an edit made while it runs stays pending.
 */
export type ScriptRecordPlan = {
  readonly unchanged: ReadonlyMap<string, string>
  readonly recording: readonly ScriptChange[]
  readonly planned: ReadonlyMap<string, string>
}

/**
 * Compares this checkout's scripts against the hashes that belong to the input cache.
 * @param ws - The checkout.
 * @param recordRoot - The record root.
 * @param paths - The checkout's files, when the caller has already listed them.
 * @returns The script record plan.
 */
export function planPostImportScripts(
  ws: Workspace,
  recordRoot: string,
  paths: readonly string[] = files(ws),
): ScriptRecordPlan {
  const previous = recorded(recordRoot)
  const unchanged = new Map<string, string>()
  const planned = new Map<string, string>()
  const recording: ScriptChange[] = []
  for (const [script, sources] of scriptUsers(ws, paths)) {
    const hash = hashOf(ws.root, script)
    if (hash !== undefined && hash === previous[script]) unchanged.set(script, hash)
    else {
      recording.push({ script, sources })
      if (hash !== undefined) planned.set(script, hash)
    }
  }
  return { unchanged, recording, planned }
}

/**
 * Lists the scripts with no recorded hash, or whose bytes differ from it.
 * @param ws - The checkout.
 * @param paths - The checkout's files, when the caller has already listed them.
 * @returns The script change list.
 */
export function changedPostImportScripts(
  ws: Workspace,
  paths?: readonly string[],
): readonly ScriptChange[] {
  return planPostImportScripts(ws, ws.root, paths).recording
}

/**
 * Records the planned hash of each script whose sources the import wrote fresh output, and returns
 * the rest, which stay pending.
 *
 * @param ws - The checkout whose record to write.
 * @param plan - The hashes planned before the import (planPostImportScripts).
 * @param fresh - Whether the import wrote a source fresh valid output (freshImport).
 * @returns The script change list.
 */
export function commitPostImportScripts(
  ws: Workspace,
  plan: ScriptRecordPlan,
  fresh: (source: string) => boolean,
): readonly ScriptChange[] {
  const records = Object.fromEntries(plan.unchanged)
  const pending: ScriptChange[] = []
  for (const change of plan.recording) {
    const hash = plan.planned.get(change.script)
    if (hash !== undefined && change.sources.every(fresh)) records[change.script] = hash
    else pending.push(change)
  }
  const path = recordPath(ws.root)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify(records, null, 2)}\n`)
  return pending
}

/**
 * The fix for a changed post-import script while an editor owns the import cache. godot-cli records
 * a script only after its own headless import, since it can't tell which version of the script the
 * editor ran (an editor may keep an old one cached).
 */
export const editorPostImportFix =
  "Close the editor and run godot-cli import, which reimports their sources and records the scripts. Reimporting them in the editor (the Import dock's Reimport) updates its cache meanwhile, but godot-cli keeps naming them until its own import, as it can't tell which version of the script the editor ran."

/** The post-import scripts an import left pending and the fix, or nothing when none is. */
export type PendingReport =
  | Record<string, never>
  | { readonly pendingPostImportScripts: readonly string[]; readonly next: string }

/**
 * A report of the scripts an import left pending, naming each and the fix.
 *
 * @param pending - The scripts left pending (commitPostImportScripts).
 * @param next - What fixes them.
 * @returns A report of the scripts an import left pending, naming each and the fix.
 */
export function pendingReport(pending: readonly ScriptChange[], next: string): PendingReport {
  return pending.length === 0
    ? {}
    : { pendingPostImportScripts: pending.map(({ script }) => script), next }
}
