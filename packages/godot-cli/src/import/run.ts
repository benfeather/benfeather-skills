import { fullOutput, ToolError, type ProcessResult } from '@benfeather-skills/engine-runtime'

import { config } from '../core/config.ts'
import { engine } from '../core/environment.ts'
import { type Context, jobOf } from '../core/operations.ts'
import { bringBackImport, snapshotRecording, type RecordingSnapshot } from './import-recording.ts'
import { restoreInvalidImports } from './invalid-imports.ts'
import { describeImportMessages, readImportLog, type ImportLog, type ImportMessage } from './log.ts'
import {
  planPostImportScripts,
  type PendingReport,
  type ScriptChange,
  type ScriptRecordPlan,
} from './post-import-scripts.ts'
import { emptyImportCache, seedImportCache } from './seed-import-cache.ts'
import { invalidatePrivateImports, staleImports, withScriptSources } from './state.ts'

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
 * How a private import went: the attempt that passed, the warnings it logged, its plan, and how
 * many .import files it put back first.
 */
export type ImportRun = {
  readonly attempts: number
  /** The first of the known and model-dependency errors it logged. */
  readonly warnings: readonly ImportMessage[]
  /** How many distinct known and model-dependency errors it logged, listed or not. */
  readonly warningCount: number
  readonly plan: ImportPlan
  readonly pending: PendingReport
  /** The .import files put back before planning, which an earlier failed import left invalid. */
  readonly restored: number
}

/** The part of an import's run its passing attempt decides. */
type ImportOutcome = Pick<ImportRun, 'attempts' | 'warnings' | 'warningCount'>

/**
 * Why one import attempt failed and its log, with the end of its output when it failed on its exit
 * or timeout, and its engine errors listed on the last attempt only, as earlier ones mostly repeat
 * them.
 */
type FailedAttempt = {
  readonly attempt: number
  readonly reason: string
  readonly log: string | null
  readonly errorCount: number
  readonly errors?: readonly ImportMessage[]
  readonly output?: string
}

const allowedAttempts = 3
// How many distinct messages a result lists; the log has the rest.
const listedMessages = 20
// How much of a failed exit's output its details keep: enough for Godot's last lines.
const outputTail = 1500

/**
 * Why an attempt failed, from its exit, its timeout and its engine errors; null when it passed.
 * @param result - The result.
 * @param found - What was found.
 * @param timeoutMs - The timeout ms.
 * @returns Why an attempt failed, from its exit, its timeout and its engine errors.
 */
export function attemptFailure(
  result: ProcessResult,
  found: ImportLog,
  timeoutMs: number,
): string | null {
  const logged = found.errors.length === 0 ? '' : `: ${describeImportMessages(found.errors)}`
  if (result.timedOut) return `timed out after ${timeoutMs / 1000} s${logged}`
  if (result.exitCode !== 0) return `exited ${result.exitCode}${logged}`
  if (found.errors.length > 0)
    return `logged ${found.errors.length} distinct engine errors${logged}`
  return null
}

/**
 * A failed attempt's details, listing its errors only when it is the last.
 * @param attempt - The attempt.
 * @param reason - The reason.
 * @param result - The result.
 * @param found - What was found.
 * @returns A failed attempt's details, listing its errors only when it is the last.
 */
function failedAttempt(
  attempt: number,
  reason: string,
  result: ProcessResult,
  found: ImportLog,
): FailedAttempt {
  const exited = result.timedOut || result.exitCode !== 0
  return {
    attempt,
    reason,
    log: result.log,
    errorCount: found.errors.length,
    ...(attempt === allowedAttempts ? { errors: found.errors.slice(0, listedMessages) } : {}),
    ...(exited ? { output: result.output.trimEnd().slice(-outputTail) } : {}),
  }
}

/**
 * Imports the private project headless, retrying a failed attempt, since a cold import's first pass
 * can log script errors for classes its class cache has yet to list. Each attempt starts with the
 * planned assets invalidated, and after a failed one with invalidated .import files put back.
 *
 * @param ctx - The operation's context, whose job keeps each attempt's log.
 * @param project - The private project's directory.
 * @param plan - The assets to reimport and each attempt's timeout (planImport).
 * @returns The passing attempt, and the known and model-dependency errors it logged, as warnings.
 * @throws ToolError IMPORT_FAILED, naming the last attempt's reason, with each attempt's in
 *   details.
 */
async function attemptImport(
  ctx: Context,
  project: string,
  plan: ImportPlan,
): Promise<ImportOutcome> {
  const failed: FailedAttempt[] = []
  let last = ''
  for (let attempt = 1; attempt <= allowedAttempts; attempt++) {
    if (attempt > 1) restoreInvalidImports(ctx.ws)
    invalidatePrivateImports(project, plan.assets)
    // oxlint-disable-next-line eslint/no-await-in-loop -- each attempt follows a failed one
    const result = await engine(ctx, ['--headless', '--editor', '--path', project, '--quit'], {
      log: jobOf(ctx).log(`import_${attempt}`),
      timeoutMs: plan.timeoutMs,
      maxOutput: 1000000,
    })
    const found = readImportLog(fullOutput(result), config(ctx.ws).engine.knownErrors)
    const reason = attemptFailure(result, found, plan.timeoutMs)
    if (reason === null)
      return {
        attempts: attempt,
        warnings: found.warnings.slice(0, listedMessages),
        warningCount: found.warnings.length,
      }
    last = reason
    failed.push(failedAttempt(attempt, reason, result, found))
  }
  restoreInvalidImports(ctx.ws)
  throw new ToolError(
    'IMPORT_FAILED',
    `Import failed after ${allowedAttempts} attempts; the last ${last}.`,
    { attempts: failed },
  )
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
