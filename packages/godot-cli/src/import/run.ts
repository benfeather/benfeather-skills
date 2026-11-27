import { constants, cpSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { changeSet, git, ToolError, type ProcessResult, type Workspace } from 'dev-runtime'

import { engine } from '../core/environment.ts'
import { type Context, jobOf } from '../core/operations.ts'
import { freshImport, snapshotImports, type ImportSnapshot } from './import-output.ts'
import { describeImportMessages, readImportLog, type ImportLog, type ImportMessage } from './log.ts'
import {
  changedPostImportScripts,
  commitPostImportScripts,
  pendingReport,
  postImportScripts,
  type PendingReport,
  type ScriptChange,
  type ScriptRecordPlan,
} from './post-import-scripts.ts'
import { emptyImportCache, seedImportCache } from './seed-import-cache.ts'
import { invalidatePrivateImports, staleImports, withScriptSources } from './state.ts'

/**
 * Puts back, from the index, each tracked .import file an import rewrote to valid=false, as Godot
 * does for a source it fails to import (an LFS pointer, say): Godot skips a source its .import file
 * calls invalid on every later import, so its loads fail until the file is restored.
 *
 * @param ws - The checkout whose .import files to check.
 * @returns The .import files it put back.
 */
export function restoreInvalidImports(ws: Workspace): string[] {
  if (ws.gitRoot === null) return []
  // An .import git doesn't hold has no copy in the index to put back.
  const invalid = changeSet(ws, { kind: 'uncommitted' })
    .paths.filter((change) => change.difference !== 'added' && change.path.endsWith('.import'))
    .map((change) => change.path)
    .filter((path) => {
      const full = join(ws.root, path)
      return existsSync(full) && /^valid=false$/mu.test(readFileSync(full, 'utf8'))
    })
  if (invalid.length > 0) git(ws.root, ['checkout', '--', ...invalid])
  return invalid
}

/** What a private import reimports, how long each attempt may take, and the cache it starts from. */
export type ImportPlan = ScriptRecordPlan & {
  /** The assets each attempt invalidates first, so Godot reimports them. */
  readonly assets: readonly string[]
  /** How long one attempt may run, in milliseconds. */
  readonly timeoutMs: number
  /** The checkout whose cache seeded an empty one, when one did. */
  readonly seededFrom?: string
  /** The post-import scripts changed since the cache's import, whose sources are among assets. */
  readonly scripts: readonly ScriptChange[]
  /** The recording scripts' sources' import files before the import, which it must rewrite. */
  readonly before: ImportSnapshot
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
  const planned = postImportScripts(ctx.ws)
  const recordOf = (recording: readonly ScriptChange[]) => ({
    planned,
    recording,
    before: snapshotImports(
      project,
      recording.flatMap(({ sources }) => sources),
    ),
  })
  if (seededFrom !== undefined) {
    const scripts = changedPostImportScripts(ctx.ws, seededFrom, planned)
    const assets = withScriptSources(staleImports(ctx.ws, project), scripts)
    return { assets, timeoutMs: importTimeoutMs, seededFrom, scripts, ...recordOf(scripts) }
  }
  // A cold import imports every source, so no script change adds to it, and records each script.
  if (cold) return { assets: [], timeoutMs: coldImportTimeoutMs, scripts: [], ...recordOf(planned) }
  const scripts = changedPostImportScripts(ctx.ws, ctx.ws.root, planned)
  const assets = withScriptSources(staleAssets ?? staleImports(ctx.ws), scripts)
  return { assets, timeoutMs: importTimeoutMs, scripts, ...recordOf(scripts) }
}

/** How a private import went: the attempt that passed, and the warnings it logged. */
export type ImportOutcome = {
  readonly attempts: number
  /** The first of the model-dependency errors it logged. */
  readonly warnings: readonly ImportMessage[]
  /** How many distinct model-dependency errors it logged, listed or not. */
  readonly warningCount: number
}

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

/** Why an attempt failed, from its exit, its timeout and its engine errors; null when it passed. */
function attemptFailure(result: ProcessResult, found: ImportLog, timeoutMs: number): string | null {
  const logged = found.errors.length === 0 ? '' : `: ${describeImportMessages(found.errors)}`
  if (result.timedOut) return `timed out after ${timeoutMs / 1000} s${logged}`
  if (result.exitCode !== 0) return `exited ${result.exitCode}${logged}`
  if (found.errors.length > 0)
    return `logged ${found.errors.length} distinct engine errors${logged}`
  return null
}

/** A failed attempt's details, listing its errors only when it is the last. */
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
 * @returns The passing attempt, and the model-dependency errors it logged, as warnings.
 * @throws ToolError IMPORT_FAILED, naming the last attempt's reason, with each attempt's in
 *   details.
 */
export async function runImport(
  ctx: Context,
  project: string,
  plan: ImportPlan,
): Promise<ImportOutcome> {
  const failed: FailedAttempt[] = []
  for (let attempt = 1; attempt <= allowedAttempts; attempt++) {
    if (attempt > 1) restoreInvalidImports(ctx.ws)
    invalidatePrivateImports(project, plan.assets)
    const result = await engine(ctx, ['--headless', '--editor', '--path', project, '--quit'], {
      log: jobOf(ctx).log(`import_${attempt}`),
      timeoutMs: plan.timeoutMs,
      maxOutput: 1000000,
    })
    const found = readImportLog(result.output)
    const reason = attemptFailure(result, found, plan.timeoutMs)
    if (reason === null)
      return {
        attempts: attempt,
        warnings: found.warnings.slice(0, listedMessages),
        warningCount: found.warnings.length,
      }
    failed.push(failedAttempt(attempt, reason, result, found))
  }
  restoreInvalidImports(ctx.ws)
  throw new ToolError(
    'IMPORT_FAILED',
    `Import failed after ${allowedAttempts} attempts; the last ${failed.at(-1)?.reason ?? 'failed'}.`,
    { attempts: failed },
  )
}

const invalidAfterImport =
  "The import wrote some of their sources no output of its own (Godot marked them valid=false, kept their old output, as when _post_import() returns null, or left it missing): read the import's errors, make the post-import script return the scene, then run godot-dev import again."

/**
 * Copies a passed private import's cache back into the checkout, then records each planned
 * post-import script whose sources it wrote fresh valid output (commitPostImportScripts,
 * freshImport), so the next import reimports only what changes after the plan, and what this one
 * failed.
 *
 * @param ws - The checkout imported.
 * @param project - The private project the import ran in.
 * @param plan - The import's plan, whose planned hashes are recorded.
 * @param filter - Which of the cache's files to copy back.
 * @returns The scripts left pending, a source of each without fresh output, with the fix.
 */
export function bringBackImport(
  ws: Workspace,
  project: string,
  plan: ImportPlan,
  filter: (source: string) => boolean,
): PendingReport {
  cpSync(join(project, '.godot'), join(ws.root, '.godot'), {
    recursive: true,
    mode: constants.COPYFILE_FICLONE,
    preserveTimestamps: true,
    filter,
  })
  const fresh = (source: string) => freshImport(project, source, plan.before)
  return pendingReport(commitPostImportScripts(ws, plan, fresh).pending, invalidAfterImport)
}
