import { spawnExec } from '../src/exec.ts'
import type { GradingContext } from '../src/grade-cohort.ts'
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
  /** Prints this to stderr and exits 1, writing no verdict. */
  | { readonly fails: string }
  /** Sleeps past any timeout a test sets. */
  | { readonly hangs: true }

/** What Codex printed when its usage limit hit, as the pilot's graders met it. */
export const USAGE_LIMIT =
  "ERROR: You've hit your usage limit. Upgrade to Pro or try again at 8:59 PM."

/**
 * Decides like a grader with one taste: the change carrying {@link PREFERRED} is better, and
 * two changes alike in that are tied.
 *
 * @param prompt - The grader's input.
 * @returns The verdict, written.
 */
export function prefer(prompt: string): GraderAct {
  const a = change(prompt, 'change-a').includes(PREFERRED)
  const b = change(prompt, 'change-b').includes(PREFERRED)
  const better = a === b ? 'tie' : a ? 'A' : 'B'
  return { writes: JSON.stringify({ better, reason: 'fake' }) }
}

/**
 * The command a fake grader runs for an act.
 *
 * @param act - What it does.
 * @returns The command line.
 */
function actCommand(act: GraderAct): readonly string[] {
  if ('writes' in act) {
    const script = 'printf %s "$1" > verdict.json; exit "$2"'
    return ['sh', '-c', script, 'grader', act.writes, String(act.exitCode ?? 0)]
  }
  if ('fails' in act) return ['sh', '-c', 'printf %s "$1" >&2; exit 1', 'grader', act.fails]
  return ['sh', '-c', 'exec sleep 30']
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
 * A grading context of real commands, a fixed clock, the fake harness's credential, and fake graders.
 *
 * @param graderFor - Picks a harness's grader; the preferring fake grader by default.
 * @param graderTimeoutMs - How long a grader may run.
 * @returns The context.
 */
export function fakeGradingContext(
  graderFor: (harness: string) => Harness = () => fakeGrader(),
  graderTimeoutMs = 10_000,
): GradingContext {
  return {
    exec: spawnExec,
    now: () => new Date('2026-12-07T01:02:03.004Z'),
    parentEnv: { PATH: Bun.env['PATH'], FAKE_TOKEN: 'token' },
    graderFor,
    graderTimeoutMs,
  }
}
