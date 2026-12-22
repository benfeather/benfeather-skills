// The attempts of a private import: Godot run headless until one passes, and why each other failed.
import { fullOutput, ToolError, type ProcessResult } from '@benfeather-skills/engine-runtime'

import { config } from '../core/config.ts'
import { engine } from '../core/environment.ts'
import { type Context, jobOf } from '../core/operations.ts'
import { restoreInvalidImports } from './invalid-imports.ts'
import { describeImportMessages, readImportLog, type ImportLog, type ImportMessage } from './log.ts'
import type { ImportPlan } from './run.ts'
import { invalidatePrivateImports } from './state.ts'

/** How an import's passing attempt went. */
export type ImportOutcome = {
  /** Which attempt passed. */
  readonly attempts: number
  /** The first of the known and model-dependency errors it logged. */
  readonly warnings: readonly ImportMessage[]
  /** How many distinct known and model-dependency errors it logged, listed or not. */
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
export async function attemptImport(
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
