// The godot-cli runs merge starts in the worktree (its gate, its GUT tests, its scenarios): one way
// to start one, on the pinned tree's sources, and one reading of how it ended: its own result,
// decoded, beside what the process did (exit, timeout, signal). Its output is its log; the result
// travels with --json as that output's last line, which only this file knows.

import { run, ToolError } from '@benfeather-skills/engine-runtime'
import type { z } from 'zod'

import { entryPointPath } from '../../entry-point.ts'
import { type Context, jobOf, resultSchema } from '../../core/operations.ts'
import { pinnedEnv } from '../../core/pinned-sources.ts'
import { checkoutEnv } from '../../core/run-environment.ts'

/** How long merge waits on a run, in seconds. */
const timeoutSeconds = 1800

/** The codes of a run that gave up waiting on the machine (slots, a lease, memory), not the branch. */
const busyCodes = new Set(['RESOURCE_BUSY', 'LOW_MEMORY', 'GATE_BUSY'])

/** The error a run reported for itself. */
type ChildError = NonNullable<z.infer<typeof resultSchema>['error']>

/** A run for merge to start: godot-cli with args in the worktree, judging the tree's files. */
export type ChildCall<T> = Readonly<{
  worktree: string
  /** The git tree its Godot sees, in place of the worktree's folders (core/pinned-sources.ts). */
  tree: string
  args: readonly string[]
  /** The name of its log in the merge job. */
  log: string
  /** Parses its result's data on a pass, as a schema's safeParse does: what the step needs of it. */
  parse: (data: unknown) => Readonly<{ success: true; data: T }> | Readonly<{ success: false }>
}>

/** A run's pass: its data, decoded, and the job it ran as, kept as evidence (null if it named none). */
export type Passed<T> = Readonly<{ ok: true; data: T; jobId: string | null }>

/** How a run ended: the process, and the result it reported itself. */
export type ChildRun<T> = Readonly<{
  exitCode: number
  timedOut: boolean
  /** The signal that ended it, or null. */
  signal: string | null
  log: string | null
  /** The end of its output, for a failure's details. */
  output: string
  /**
   * Its own result: the data of a pass, decoded, or its error; null when it reported none merge can
   * read, as a run that crashed, or a pass whose data isn't what the step needs.
   */
  result:
    | Passed<T>
    | Readonly<{ ok: false; error: NonNullable<z.infer<typeof resultSchema>['error']> }>
    | null
}>

/** The run merge started, as its failure names it. */
export type ChildStep = Readonly<{
  /** The branch it checked, and the worktree it ran in. */
  branch: string
  worktree: string
  /** What ran, as a message's subject: `Its GUT tests`. */
  what: string
  /** The code of a verdict against the branch, where the run reported none of its own. */
  code: string
  /** Details.state of a verdict against the branch. */
  state: string
  /** Whether a verdict the run reported keeps the run's own code, not `code`. */
  ownCode: boolean
}>

/**
 * This godot-cli's command line, which merge runs in a worktree; GODOT_CLI_SELF replaces it, as
 * tests do with a fake gate.
 * @param ctx - The operation's context.
 * @returns This godot-cli's command line, which merge runs in a worktree.
 */
function selfCommand(ctx: Context): string[] {
  const replaced = ctx.env['GODOT_CLI_SELF']
  return replaced === undefined || replaced === ''
    ? [process.execPath, entryPointPath('cli')]
    : [replaced]
}

/**
 * The result a line of output holds, if it holds one.
 * @param line - The line.
 * @returns The result a line of output holds, if it holds one.
 */
function parsedResult(line: string) {
  if (!line.startsWith('{')) return null
  try {
    const parsed = resultSchema.safeParse(JSON.parse(line))
    return parsed.success ? parsed.data : null
  } catch {
    // A line of log that starts with a brace is no result.
    return null
  }
}

/**
 * The run's own result, decoded: the last line of its output that parses as one.
 * @param output - The output.
 * @param parse - The parse.
 * @returns The run's own result, decoded.
 */
function decoded<T>(output: string, parse: ChildCall<T>['parse']): ChildRun<T>['result'] {
  const reported = output
    .trimEnd()
    .split('\n')
    .toReversed()
    .map((line) => parsedResult(line))
    .find((result) => result !== null)
  if (reported?.error !== undefined && reported.error !== null)
    return { ok: false, error: reported.error }
  // A run that printed no result, as a stand-in gate, passes with no data.
  const parsed = parse(reported?.data ?? undefined)
  return parsed.success ? { ok: true, data: parsed.data, jobId: reported?.jobId ?? null } : null
}

/**
 * Runs godot-cli with the call's args in its worktree, on the call's tree as pinned sources, its
 * output in the merge job's log.
 * @param ctx - The operation's context.
 * @param call - The call.
 * @returns What it gives.
 */
export async function runChild<T>(ctx: Context, call: ChildCall<T>): Promise<ChildRun<T>> {
  const job = jobOf(ctx)
  const ended = await run([...selfCommand(ctx), ...call.args, '--json'], {
    cwd: call.worktree,
    // The worktree's .env settings are its own, never shadowed by the merge's environment.
    env: { ...checkoutEnv(call.worktree, ctx.env), ...pinnedEnv(call.tree) },
    signal: ctx.signal,
    timeoutMs: timeoutSeconds * 1000,
    log: job.log(call.log),
    maxOutput: 200_000,
  })
  return {
    exitCode: ended.exitCode,
    timedOut: ended.timedOut,
    signal: ended.signal ?? null,
    log: ended.log,
    output: ended.output.slice(-4000),
    result: decoded(ended.output, call.parse),
  }
}

/**
 * The failure of a run that reported its own error.
 * @param child - The run.
 * @param step - The step.
 * @param error - The error.
 * @returns The failure of a run that reported its own error.
 */
function reportedFailure(child: ChildRun<unknown>, step: ChildStep, error: ChildError): ToolError {
  const where = `${step.branch} in ${step.worktree}`
  const base = { worktree: step.worktree, log: child.log, details: error.details }
  if (busyCodes.has(error.code))
    return new ToolError(
      error.code,
      `${step.what} reached no verdict on ${where}: ${error.message} That is the machine, not the branch. Run merge check ${step.branch} again once it frees (doctor lists the engine slots and the memory they claim).`,
      { ...base, state: 'gate-busy' },
      { retryable: true },
    )
  // Retryable is the run's own word, with its own way out (an editor refresh, a pending import).
  if (error.retryable)
    return new ToolError(
      error.code,
      `${step.what} reached no verdict on ${where}: ${error.message} Do as it says, then run merge check ${step.branch} again.`,
      { ...base, state: step.state },
      { retryable: true },
    )
  return new ToolError(
    step.ownCode ? error.code : step.code,
    `${step.what} failed on ${where}: ${error.message} Fix it there, commit, then run merge check ${step.branch} again.`,
    { ...base, state: step.state, code: error.code, output: child.output },
  )
}

/**
 * The pass of a run that passed.
 *
 * @param child - The run.
 * @param step - The step.
 * @returns The pass of a run that passed.
 * @throws ToolError for any other: PROCESS_TIMEOUT or PROCESS_KILLED (retryable, state gate-busy)
 *   for one merge's wait or a signal ended, which gave no verdict; the run's own code, details and
 *   `retryable` for one that reported an error, state gate-busy when it gave up on the machine
 *   (RESOURCE_BUSY, LOW_MEMORY, GATE_BUSY), else the step's state, a verdict taking the step's code
 *   unless the step keeps the run's; the step's code for one that failed and reported none;
 *   CHILD_RESULT_MISSING for a pass without the data the step needs.
 */
export function childPass<T>(child: ChildRun<T>, step: ChildStep): Passed<T> {
  const where = `${step.branch} in ${step.worktree}`
  const base = { worktree: step.worktree, log: child.log, output: child.output }
  const noVerdict = (code: string, how: string) =>
    new ToolError(
      code,
      `${step.what} ${how} on ${where} and gave no verdict. Run merge check ${step.branch} again, or run them there with job start to see where they stall.`,
      { ...base, state: 'gate-busy' },
      { retryable: true },
    )
  if (child.timedOut)
    throw noVerdict('PROCESS_TIMEOUT', `ran past merge's ${timeoutSeconds} s wait`)
  if (child.result?.ok === false) throw reportedFailure(child, step, child.result.error)
  if (child.signal !== null) throw noVerdict('PROCESS_KILLED', `was ended by ${child.signal}`)
  if (child.exitCode !== 0)
    throw new ToolError(
      step.code,
      `${step.what} failed on ${where}. Fix it there, commit, then run merge check ${step.branch} again.`,
      { ...base, state: step.state },
    )
  if (child.result === null)
    throw new ToolError(
      'CHILD_RESULT_MISSING',
      `${step.what} exited 0 on ${where} without the result merge reads its verdict from.`,
      base,
    )
  return child.result
}
