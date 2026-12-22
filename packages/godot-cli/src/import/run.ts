import type { Context } from '../core/operations.ts'
import { attemptImport, type ImportOutcome } from './attempt.ts'
import { bringBackImport, snapshotRecording, type RecordingSnapshot } from './import-recording.ts'
import { restoreInvalidImports } from './invalid-imports.ts'
import {
  planPostImportScripts,
  type PendingReport,
  type ScriptChange,
  type ScriptRecordPlan,
} from './post-import-scripts.ts'
import { emptyImportCache, seedImportCache } from './seed-import-cache.ts'
import { staleImports, withScriptSources } from './state.ts'

/** What a private import reimports, how long each attempt may take, and the cache it starts from. */
export type ImportPlan = ScriptRecordPlan &
  RecordingSnapshot & {
    /** The assets each attempt invalidates first, so Godot reimports them. */
    readonly assets: readonly string[]
    /** How long one attempt may run, in milliseconds. */
    readonly timeoutMs: number
    /** The checkout whose cache seeded an empty one, when one did. */
    readonly seededFrom: string | undefined
    /** The post-import scripts changed since the cache's import, whose sources are among assets. */
    readonly scripts: readonly ScriptChange[]
  }

const importTimeoutMs = 180_000
const coldImportTimeoutMs = 600_000

/**
 * Plans a private import: a checkout with no cache is seeded from a same-commit checkout when it
 * can, and otherwise imports everything under the longer cold timeout. A warm or seeded cache also
 * reimports each source whose post-import script changed since the cache's import.
 *
 * @param ctx - The operation's context, whose checkout is imported.
 * @param project - The private project's directory.
 * @param staleAssets - The assets known stale, when the caller has already scanned for them.
 * @returns The assets to reimport, the attempt timeout and the checkout that seeded the cache.
 */
export function planImport(
  ctx: Context,
  project: string,
  staleAssets?: readonly string[],
): ImportPlan {
  const cold = emptyImportCache(ctx.ws.root)
  const seededFrom = cold ? seedImportCache(ctx.ws, project) : undefined
  const scriptPlan = planPostImportScripts(ctx.ws, seededFrom ?? ctx.ws.root)
  const { recording } = scriptPlan
  const inputs = { ...scriptPlan, ...snapshotRecording(project, recording) }
  // A cold import imports everything, so no script change adds to it.
  if (cold && seededFrom === undefined)
    return { assets: [], timeoutMs: coldImportTimeoutMs, seededFrom, scripts: [], ...inputs }
  const stale =
    (seededFrom === undefined ? staleAssets : undefined) ??
    staleImports(ctx.ws, { cacheRoot: project, vouched: ctx.snapshot?.vouched })
  return {
    assets: withScriptSources(stale, recording),
    timeoutMs: importTimeoutMs,
    seededFrom,
    scripts: recording,
    ...inputs,
  }
}

/**
 * How a private import went: the attempt that passed, its plan, and how many .import files it put
 * back first.
 */
export type ImportRun = ImportOutcome & {
  readonly plan: ImportPlan
  readonly pending: PendingReport
  /** The .import files put back before planning, which an earlier failed import left invalid. */
  readonly restored: number
}

/**
 * Runs the private import: puts back .import files an earlier import left invalid, plans the
 * import, and publishes its cache and verified hook records on success. Under a staged gate, an
 * import that needed a retry or failed drops the tree's cache (Context's `snapshot`).
 *
 * @param ctx - The operation's context, whose checkout is imported.
 * @param project - The private project's directory.
 * @param staleAssets - The assets known stale, when the caller has already scanned for them.
 * @param filter - Which of the private project's files to copy back to the checkout.
 * @returns The plan, the passing attempt and what is left pending.
 */
export async function runImport(
  ctx: Context,
  project: string,
  staleAssets: readonly string[] | undefined,
  filter: (source: string) => boolean,
): Promise<ImportRun> {
  // Godot writes .import files through the private project's links.
  const restored = restoreInvalidImports(ctx.ws).length
  // A staged gate never publishes a cache an attempt failed or was cut short in, or that a copy
  // left half brought back: its records may be of output Godot never finished.
  let clean = false
  try {
    const plan = planImport(ctx, project, staleAssets)
    const result = await attemptImport(ctx, project, plan)
    try {
      const pending = bringBackImport(ctx.ws, project, plan, filter)
      clean = result.attempts === 1
      return { ...result, plan, pending, restored }
    } catch (error) {
      restoreInvalidImports(ctx.ws)
      throw error
    }
  } finally {
    if (!clean) ctx.snapshot?.dropCache()
  }
}
