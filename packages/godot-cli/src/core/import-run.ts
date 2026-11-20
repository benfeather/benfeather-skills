import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { git, ToolError, type ProcessResult, type Workspace } from 'dev-runtime'

import { engine } from './environment.ts'
import {
  describeImportMessages,
  readImportLog,
  type ImportLog,
  type ImportMessage,
} from './import-log.ts'
import { invalidatePrivateImports, staleImports } from './import-state.ts'
import { type Context, jobOf } from './operations.ts'
import { emptyImportCache, seedImportCache } from './seed-import-cache.ts'

/**
 * Puts back, from the index, each tracked .import file an import rewrote to valid=false, as Godot
 * does for a source it fails to import (an LFS pointer, say): Godot skips a source its .import file
 * calls invalid on every later import, so its loads fail until the file is restored.
 *
 * @returns The .import files it put back.
 */
export function restoreInvalidImports(ws: Workspace): string[] {
  if (!ws.hasGit) return []
  const invalid = git(ws.root, ['diff', '--name-only', '-z', '--', '*.import'])
    .split('\0')
    .filter((path) => {
      const full = join(ws.root, path)
      return path !== '' && existsSync(full) && /^valid=false$/mu.test(readFileSync(full, 'utf8'))
    })
  if (invalid.length > 0) git(ws.root, ['checkout', '--', ...invalid])
  return invalid
}

/** What a private import reimports, how long each attempt may take, and the cache it starts from. */
export type ImportPlan = {
  readonly assets: readonly string[]
  readonly timeoutMs: number
  /** The checkout whose cache seeded an empty one, when one did. */
  readonly seededFrom?: string
}

const importTimeoutMs = 180_000
const coldImportTimeoutMs = 600_000

/**
 * Plans a private import: a checkout with no cache is seeded from a same-commit checkout when it
 * can, and otherwise imports everything under the longer cold timeout.
 *
 * @param staleAssets - The assets known stale, when the caller has already scanned for them.
 */
export function planImport(
  ctx: Context,
  project: string,
  staleAssets?: readonly string[],
): ImportPlan {
  const cold = emptyImportCache(ctx.ws.root)
  const seededFrom = cold ? seedImportCache(ctx.ws, project) : undefined
  if (seededFrom !== undefined)
    return { assets: staleImports(ctx.ws, project), timeoutMs: importTimeoutMs, seededFrom }
  return {
    assets: staleAssets ?? staleImports(ctx.ws),
    timeoutMs: cold ? coldImportTimeoutMs : importTimeoutMs,
  }
}

/** How a private import went: the attempt that passed, and the warnings it logged. */
export type ImportOutcome = {
  readonly attempts: number
  readonly warnings: readonly ImportMessage[]
}

/** Why one import attempt failed, with the engine errors it logged and its log. */
type FailedAttempt = {
  readonly attempt: number
  readonly reason: string
  readonly errors: readonly ImportMessage[]
  readonly log: string | null
}

const allowedAttempts = 3
// How many distinct messages an attempt's details list; its log has the rest.
const listedMessages = 20

/** Why an attempt failed, from its exit, its timeout and its engine errors; null when it passed. */
function attemptFailure(result: ProcessResult, found: ImportLog, timeoutMs: number): string | null {
  const logged = found.errors.length === 0 ? '' : `: ${describeImportMessages(found.errors)}`
  if (result.timedOut) return `timed out after ${timeoutMs / 1000} s${logged}`
  if (result.exitCode !== 0) return `exited ${result.exitCode}${logged}`
  if (found.errors.length > 0)
    return `logged ${found.errors.length} distinct engine errors${logged}`
  return null
}

/**
 * Imports the private project headless, retrying a failed attempt, since a cold import's first pass
 * can log script errors for classes its class cache has yet to list. Each attempt starts with the
 * planned assets invalidated, and after a failed one with invalidated .import files put back.
 *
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
    const result = await engine(ctx.ws, ['--headless', '--editor', '--path', project, '--quit'], {
      env: ctx.env,
      signal: ctx.signal,
      log: jobOf(ctx).log(`import_${attempt}`),
      timeoutMs: plan.timeoutMs,
      maxOutput: 1000000,
    })
    const found = readImportLog(result.output)
    const reason = attemptFailure(result, found, plan.timeoutMs)
    if (reason === null)
      return { attempts: attempt, warnings: found.warnings.slice(0, listedMessages) }
    failed.push({ attempt, reason, errors: found.errors.slice(0, listedMessages), log: result.log })
  }
  restoreInvalidImports(ctx.ws)
  throw new ToolError(
    'IMPORT_FAILED',
    `Import failed after ${allowedAttempts} attempts; the last ${failed.at(-1)?.reason ?? 'failed'}.`,
    { attempts: failed },
  )
}
