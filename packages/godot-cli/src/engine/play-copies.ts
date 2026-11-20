import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { alive, ToolError } from 'dev-runtime'

import type { Context } from '../core/operations.ts'
import { stopProcess, type ManagedProcess } from '../editor/processes.ts'
import { startFailure } from './start-failure.ts'

// How long play watches each copy start, from its log's first appearing.
const START_WAIT_MS = 15_000

/** A copy that showed no window, and why. */
type CopyFailure = Readonly<{ copy: number; error: Readonly<ToolError> }>

/** Whether `path` appears before `ended` holds, polling. */
async function appeared(path: string, ended: () => boolean, signal: AbortSignal): Promise<boolean> {
  for (;;) {
    signal.throwIfAborted()
    // Asked before the check, so a log written just before the worker ended still counts.
    const over = ended()
    if (existsSync(path)) return true
    if (over) return false
    await Bun.sleep(100)
  }
}

/** How a copy ended, from the exit status (or `stopped`) the worker marked it with. */
function outcomeOf(marker: string): string {
  const mark = existsSync(marker) ? readFileSync(marker, 'utf8').trim() : 'stopped'
  return mark === 'stopped' ? 'stopped with the play worker' : `exit ${mark}`
}

/** Why a copy never started: the worker ended first, and how the host had ended, when it had. */
function neverStarted(dir: string, log: string): ToolError {
  const host = join(dir, 'copy_1.exit')
  const why = existsSync(host) ? ` after the host, copy 1, ended (${outcomeOf(host)})` : ''
  return new ToolError(
    'PLAY_EXITED',
    `It never started: the play worker ended first${why}. Log: ${log}.`,
    { log },
  )
}

/** Why copy `copy` of the group showed no window, or null when it is running or still starting. */
async function copyFailure(
  ctx: Context,
  group: Parameters<typeof copiesStarted>[1],
  env: Context['env'],
  { copy, waitMs }: Readonly<{ copy: number; waitMs: number }>,
): Promise<ToolError | null> {
  const { worker, dir } = group
  const log = join(dir, `copy_${copy}.log`)
  const marker = join(dir, `copy_${copy}.exit`)
  const workerEnded = () => !alive(worker.pid, worker.identity)
  // A later copy starts once the host is ready, which the worker waits up to a minute for, so each
  // copy's watch starts with its log.
  if (!(await appeared(log, workerEnded, ctx.signal))) return neverStarted(dir, worker.log)
  return startFailure(
    {
      log,
      ended: () => existsSync(marker) || workerEnded(),
      outcome: () => outcomeOf(marker),
      env,
    },
    waitMs,
  )
}

/** The group's failure: the first failed copy's code, naming each failed copy's own failure. */
function groupFailure(first: CopyFailure, failures: readonly CopyFailure[], copies: number) {
  return new ToolError(
    first.error.code,
    `${failures.length} of ${copies} copies opened no window, so play stopped them all. ${failures.map(({ copy, error }) => `Copy ${copy}: ${error.message}`).join(' ')}`,
    {
      copies: failures.map(({ copy, error }) => ({
        copy,
        code: error.code,
        message: error.message,
        details: error.details,
      })),
    },
  )
}

/**
 * Waits for each copy the play worker starts to show its window, as playStarted does for one copy:
 * Godot naming its renderer, or its wait running out with the copy still alive. A group with any
 * copy that opens no window, exits as it starts or never starts is stopped whole, and fails play.
 *
 * @param ctx - The checkout the copies play in
 * @param group - The play worker, as startProcess recorded it, the folder it logs each copy in
 *   (copy_N.log, and copy_N.exit once that copy ends) and how many copies it starts
 * @param env - The environment the copies were started with
 * @param waitMs - How long to watch each copy, from its log's appearing, before taking it as
 *   running
 * @throws DISPLAY_UNAVAILABLE or PLAY_EXITED, the first failed copy's, naming each failed copy's
 */
export async function copiesStarted(
  ctx: Context,
  group: Readonly<{ worker: ManagedProcess; dir: string; copies: number }>,
  env: Context['env'],
  waitMs = START_WAIT_MS,
): Promise<void> {
  try {
    const found = await Promise.all(
      Array.from({ length: group.copies }, (_, index) =>
        copyFailure(ctx, group, env, { copy: index + 1, waitMs }),
      ),
    )
    const failures = found.flatMap((error, index) =>
      error === null ? [] : [{ copy: index + 1, error }],
    )
    const [first] = failures
    if (first !== undefined) throw groupFailure(first, failures, group.copies)
  } catch (error) {
    await stopProcess(ctx, group.worker.name)
    throw error
  }
}
