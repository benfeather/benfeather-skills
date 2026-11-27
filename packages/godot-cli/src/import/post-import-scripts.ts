// Post-import scripts: an EditorScenePostImport a .import file names in import_script/path. Godot
// keys a reimport on the source and its .import params, never the script's contents, so godot-dev
// records a hash of each script and its Godot-resolved dependencies. It records a hash only after
// an import writes fresh output for every source and the input files still match the snapshot.
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { files, type Workspace } from 'dev-runtime'
import { z } from 'zod'

import { hiddenFromImport } from '../change/place.ts'
import { stateFolder } from '../core/context.ts'
import { sourceIdentity } from './source-snapshot.ts'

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
const scriptRecord = z.object({ hash: z.string(), dependencies: z.array(resourcePath) })
const record = z.record(resourcePath, scriptRecord)
/** The inputs Godot resolved for a successfully imported hook and their combined hash. */
export type ScriptRecord = z.infer<typeof scriptRecord>

/** Where a checkout keeps each post-import script's hash at its last import. */
const recordPath = (root: string): string => join(stateFolder(root), 'post-import-scripts.json')

/** Each post-import script the checkout's .import files name, with the sources naming it. */
function scriptUsers(ws: Workspace): Map<string, string[]> {
  const memo = new Map<string, boolean>()
  const users = new Map<string, string[]>()
  for (const path of files(ws)) {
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

/** Hashes each resolved project path and its bytes. A missing file makes the record stale. */
function hashOf(root: string, paths: readonly string[]): string | undefined {
  const hash = createHash('sha256')
  for (const path of paths) {
    try {
      const bytes = readFileSync(join(root, path.slice('res://'.length)))
      hash.update(JSON.stringify([path, bytes.length])).update(bytes)
    } catch {
      return undefined
    }
  }
  return hash.digest('hex')
}

/** The last import's records. A checkout with a hash-only legacy record is resolved afresh. */
function recorded(root: string): Readonly<Record<string, ScriptRecord>> {
  try {
    return record.parse(JSON.parse(readFileSync(recordPath(root), 'utf8')))
  } catch {
    return {}
  }
}

/** The unchanged records to carry from the cache's checkout and the scripts to reimport. */
export type ScriptRecordPlan = {
  readonly unchanged: ReadonlyMap<string, ScriptRecord>
  readonly recording: readonly ScriptChange[]
}

/** Compares this checkout's files against the records that belong to the input cache. */
export function planPostImportScripts(ws: Workspace, recordRoot: string): ScriptRecordPlan {
  const previous = recorded(recordRoot)
  const unchanged = new Map<string, ScriptRecord>()
  const recording: ScriptChange[] = []
  for (const [script, sources] of scriptUsers(ws)) {
    const entry = previous[script]
    if (entry !== undefined && hashOf(ws.root, [script, ...entry.dependencies]) === entry.hash)
      unchanged.set(script, entry)
    else recording.push({ script, sources })
  }
  return { unchanged, recording }
}

/** Lists hooks with no record or with changes to the hook or any of its recorded dependencies. */
export function changedPostImportScripts(ws: Workspace): readonly ScriptChange[] {
  return planPostImportScripts(ws, ws.root).recording
}

/** Hashes the resolved inputs only if they still match the pre-import snapshot. */
function resolvedRecord(
  project: string,
  before: ReadonlyMap<string, string>,
  script: string,
  resolved: readonly string[],
): ScriptRecord | undefined {
  const paths = [script, ...resolved]
  const uidFiles = paths.map((path) => `${path}.uid`).filter((path) => before.has(path))
  const dependencies = [...resolved, ...uidFiles].toSorted()
  const hash = hashOf(project, [script, ...dependencies])
  if (hash === undefined) return undefined
  const stable = [...paths, ...uidFiles].every((path) => {
    const identity = before.get(path)
    return (
      identity !== undefined &&
      identity === sourceIdentity(join(project, path.slice('res://'.length)))
    )
  })
  return stable ? { hash, dependencies } : undefined
}

/** Records the resolved inputs of hooks whose import used unchanged inputs and wrote fresh output. */
export function commitPostImportScripts(
  ws: Workspace,
  plan: ScriptRecordPlan,
  inputs: {
    readonly project: string
    readonly before: ReadonlyMap<string, string>
    readonly resolved: ReadonlyMap<string, readonly string[]>
    readonly fresh: (source: string) => boolean
  },
): readonly ScriptChange[] {
  const records = Object.fromEntries(plan.unchanged)
  const pending: ScriptChange[] = []
  for (const change of plan.recording) {
    const { script, sources } = change
    const dependencies = inputs.resolved.get(script)
    const entry =
      dependencies !== undefined && sources.every((source) => inputs.fresh(source))
        ? resolvedRecord(inputs.project, inputs.before, script, dependencies)
        : undefined
    if (entry === undefined) pending.push(change)
    else records[script] = entry
  }
  const path = recordPath(ws.root)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify(records, null, 2)}\n`)
  return pending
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
