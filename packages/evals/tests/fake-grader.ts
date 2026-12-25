import { waitLimitMs } from '@benfeather-skills/vitest-setup/waits'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { type Exec, type ExecResult, spawnExec } from '../src/exec.ts'
import type { GradingContext } from '../src/grade-cohort.ts'
import { VERDICT_FILE } from '../src/grader-input.ts'
import type { Harness } from '../src/harness.ts'
import { EMPTY_TRANSCRIPT } from '../src/transcript.ts'
import { fakeHarness } from './fake-harness.ts'

/** Marks a change the fake grader prefers. */
export const PREFERRED = '# preferred'

/**
 * Reads one change out of a grader prompt.
 *
 * @param prompt - The grader's input.
 * @param tag - `change-a` or `change-b`.
 * @returns The change's text.
 */
function change(prompt: string, tag: string): string {
  return prompt.slice(prompt.indexOf(`<${tag}>`), prompt.indexOf(`</${tag}>`))
}

/** What a fake grader does with one input. */
export type GraderAct =
  /** Writes this as its verdict file and exits with `exitCode`, 0 by default. */
  | { readonly writes: string; readonly exitCode?: number }
  /** Prints `fails` to stderr and `prints`, nothing by default, to stdout, and exits 1, writing no verdict. */
  | { readonly fails: string; readonly prints?: string }
  /** Sleeps past any timeout a test sets. */
  | { readonly hangs: true }

/** What Codex printed when its usage limit hit, as the pilot's graders met it. */
export const USAGE_LIMIT =
  "ERROR: You've hit your usage limit. Upgrade to Pro or try again at 8:59 PM."

/**
 * Tells whether a grader's input asks for a verdict on two changes, rather than for why one
 * condition was preferred.
 *
 * @param prompt - The grader's input.
 * @returns True for a judgement.
 */
export function asksForVerdict(prompt: string): boolean {
  return !prompt.includes('<reasons>')
}

/**
 * Decides like a grader with one taste: the change carrying {@link PREFERRED} is better, and
 * two changes alike in that are tied. Asked why, it gives the one line its first reason supports.
 *
 * @param prompt - The grader's input.
 * @returns The verdict, written.
 */
export function prefer(prompt: string): GraderAct {
  if (!asksForVerdict(prompt)) {
    return { writes: JSON.stringify({ why: [{ did: 'is marked as preferred', reasons: [1] }] }) }
  }
  const a = change(prompt, 'change-a').includes(PREFERRED)
  const b = change(prompt, 'change-b').includes(PREFERRED)
  const better = a === b ? 'tie' : a ? 'A' : 'B'
  return { writes: JSON.stringify({ better, reason: 'fake' }) }
}

/** The script a fake grader's shell runs for each kind of act; its arguments follow `$0`. */
const ACT_SCRIPTS = {
  writes: `printf %s "$1" > ${VERDICT_FILE}; exit "$2"`,
  fails: 'printf %s "$1" >&2; printf %s "$2"; exit 1',
  hangs: 'exec sleep 30',
} as const

/**
 * The command a fake grader runs for an act.
 *
 * @param act - What it does.
 * @returns The command line.
 */
function actCommand(act: GraderAct): ReturnType<Harness['command']> {
  if ('writes' in act) {
    return ['sh', '-c', ACT_SCRIPTS.writes, 'grader', act.writes, String(act.exitCode ?? 0)]
  }
  if ('fails' in act) return ['sh', '-c', ACT_SCRIPTS.fails, 'grader', act.fails, act.prints ?? '']
  return ['sh', '-c', ACT_SCRIPTS.hangs]
}

/**
 * Reads back the act a fake grader's command line carries.
 *
 * @param command - A command line.
 * @returns The act, or `undefined` when the command is no fake grader's.
 */
function actOf(command: readonly string[]): GraderAct | undefined {
  const [program, flag, script, , first = '', second] = command
  if (program !== 'sh' || flag !== '-c') return undefined
  if (script === ACT_SCRIPTS.writes) return { writes: first, exitCode: Number(second) }
  if (script === ACT_SCRIPTS.fails) return { fails: first, prints: second ?? '' }
  if (script === ACT_SCRIPTS.hangs) return { hangs: true }
  return undefined
}

/** What a command that a timeout killed leaves behind: SIGTERM's exit status, and no output. */
const TIMED_OUT: ExecResult = { exitCode: 143, stdout: '', stderr: '' }

/** What a command that did nothing and succeeded leaves behind. */
const SUCCEEDED: ExecResult = { exitCode: 0, stdout: '', stderr: '' }

/**
 * Commands for grading without spawning a process: a fake grader's act is done in process,
 * and git and the fixture's checks succeed without touching the disk, as they do for a run of
 * the greet fixture that applied its fix. A hang returns at once with a timeout's exit status.
 *
 * @param command - The program and its arguments.
 * @param options - The folder a grader writes its verdict in.
 * @returns The outcome.
 * @throws Error when the command is neither git, `sh -c` nor a fake grader's.
 */
export const inProcessExec: Exec = async (command, options = {}) => {
  const act = actOf(command)
  if (act === undefined) {
    if (command[0] === 'git' || (command[0] === 'sh' && command[1] === '-c')) return SUCCEEDED
    throw new Error(`no in-process stand-in for: ${command.join(' ')}`)
  }
  if ('hangs' in act) return TIMED_OUT
  if ('fails' in act) return { exitCode: 1, stdout: act.prints ?? '', stderr: act.fails }
  await writeFile(join(options.cwd ?? '.', VERDICT_FILE), act.writes)
  return { ...SUCCEEDED, exitCode: act.exitCode ?? 0 }
}

/**
 * Commands as {@link inProcessExec} runs them, except a hanging grader: that one runs as a real
 * process, so its grader timeout must kill it.
 *
 * @param command - The program and its arguments.
 * @param options - Its folder and timeout.
 * @returns The outcome.
 */
export const spawnHangExec: Exec = (command, options = {}) => {
  const act = actOf(command)
  return act !== undefined && 'hangs' in act
    ? spawnExec(command, options)
    : inProcessExec(command, options)
}

/**
 * A grader whose agent is a shell script doing what `decide` says.
 *
 * @param decide - Turns the grader's input into what it does.
 * @returns The grader's harness.
 */
export function fakeGrader(decide: (prompt: string) => GraderAct = prefer): Harness {
  return {
    ...fakeHarness,
    name: 'fake-grader',
    command: ({ prompt }) => actCommand(decide(prompt)),
    parseTranscript: () => ({ ...EMPTY_TRANSCRIPT, completed: true }),
  }
}

/**
 * A grading context of a fixed clock, the fake harness's credential, and fake graders.
 *
 * @param graderFor - Picks a harness's grader; the preferring fake grader by default.
 * @param graderTimeoutMs - How long a grader may run.
 * @param exec - Runs commands; real processes by default, {@link inProcessExec} for none.
 * @returns The context.
 */
export function fakeGradingContext(
  graderFor: (harness: string) => Harness = () => fakeGrader(),
  graderTimeoutMs = waitLimitMs,
  exec: Exec = spawnExec,
): GradingContext {
  return {
    exec,
    now: () => new Date('2026-12-07T01:02:03.004Z'),
    parentEnv: { PATH: Bun.env['PATH'], FAKE_TOKEN: 'token' },
    graderFor,
    askedGraderFor: () => {
      throw new Error('a fixture with only command checks asks nobody')
    },
    graderTimeoutMs,
    orders: 'both',
  }
}

/** What a fake grader does when an asked check asks it: answers, or fails with this on stderr. */
export type Reply =
  | { readonly no: readonly number[]; readonly costUsd?: number }
  | { readonly fails: string }

/**
 * A grading context whose asked checks get these replies in turn.
 *
 * @param replies - What the grader does each time it is asked.
 * @returns The context, and what the grader was given so far, an input for each ask.
 */
export function answering(replies: readonly Reply[]): {
  readonly context: GradingContext
  readonly inputs: readonly string[]
} {
  const inputs: string[] = []
  const askedGraderFor = (): Harness => {
    let costUsd: number | null = null
    const grader = fakeGrader((prompt) => {
      const reply = replies[inputs.length]
      inputs.push(prompt)
      if (reply === undefined) throw new Error('asked more often than the test expects')
      if ('fails' in reply) return reply
      costUsd = reply.costUsd ?? null
      return { writes: JSON.stringify({ no: reply.no }) }
    })
    return { ...grader, parseTranscript: () => ({ ...EMPTY_TRANSCRIPT, completed: true, costUsd }) }
  }
  return { context: { ...fakeGradingContext(), askedGraderFor }, inputs }
}
