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

/**
 * Decides like a grader with one taste: the change carrying {@link PREFERRED} is better, and
 * two changes alike in that are tied.
 *
 * @param prompt - The grader's input.
 * @returns The verdict as the grader would write it.
 */
function prefer(prompt: string): string {
  const a = change(prompt, 'change-a').includes(PREFERRED)
  const b = change(prompt, 'change-b').includes(PREFERRED)
  const better = a === b ? 'tie' : a ? 'A' : 'B'
  return JSON.stringify({ better, reason: 'fake' })
}

/**
 * A grader whose agent is a shell script writing the verdict `decide` returns.
 *
 * @param decide - Turns the grader's input into the verdict file's text, or undefined to write none.
 * @returns The grader's harness.
 */
export function fakeGrader(decide: (prompt: string) => string | undefined = prefer): Harness {
  return {
    ...fakeHarness,
    name: 'fake-grader',
    command: ({ prompt }) => {
      const verdict = decide(prompt)
      return verdict === undefined
        ? ['true']
        : ['sh', '-c', 'printf %s "$1" > verdict.json', 'grader', verdict]
    },
    parseTranscript: () => ({ ...EMPTY_TRANSCRIPT, completed: true }),
  }
}

/**
 * A grading context of real commands, a fixed clock, the fake harness's credential, and fake graders.
 *
 * @param graderFor - Picks a harness's grader; the preferring fake grader by default.
 * @returns The context.
 */
export function fakeGradingContext(
  graderFor: (harness: string) => Harness = () => fakeGrader(),
): GradingContext {
  return {
    exec: spawnExec,
    now: () => new Date('2026-12-07T01:02:03.004Z'),
    parentEnv: { PATH: Bun.env['PATH'], FAKE_TOKEN: 'token' },
    graderFor,
  }
}
