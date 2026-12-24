import { describe, expect, it } from 'vitest'

import { EvalsError } from '../src/evals-error.ts'
import type { Harness } from '../src/harness.ts'
import { judge as judgeWithUsage, type JudgeContext, type Verdict } from '../src/judge.ts'
import { EMPTY_TRANSCRIPT } from '../src/transcript.ts'
import { running } from './fake-harness.ts'
import { fakeGrader, fakeGradingContext, USAGE_LIMIT } from './fake-grader.ts'

/** A grader timeout short enough for a test: only a hanging grader gets it. */
const SHORT_TIMEOUT_MS = 200

const context = fakeGradingContext()

/** What a fake grader's transcript reports its session used. */
const USAGE = {
  turns: 2,
  tokens: { input: 10, output: 20, cacheRead: 30, cacheWrite: 40 },
  costUsd: 0.05,
}

/**
 * Judges, and drops what the judgement used.
 *
 * @param input - The grader's whole input.
 * @param grader - The grader's harness.
 * @param judging - What judging reaches.
 * @returns The verdict.
 */
async function judge(input: string, grader: Harness, judging: JudgeContext): Promise<Verdict> {
  return (await judgeWithUsage(input, grader, judging)).verdict
}

/**
 * A grader whose transcript reports {@link USAGE}.
 *
 * @param grader - The grader.
 * @returns The grader, metered.
 */
function metered(grader: Harness): Harness {
  return {
    ...grader,
    parseTranscript: () => ({ ...EMPTY_TRANSCRIPT, ...USAGE, completed: true }),
  }
}

describe('judge', () => {
  it('reads a grader’s verdict', async () => {
    const grader = fakeGrader(() => ({ writes: '{"better": "B", "reason": "tidier"}' }))
    expect(await judge('input', grader, context)).toEqual({ better: 'B', reason: 'tidier' })
  })

  it('reads a verdict that ends the file after a stray prefix', async () => {
    const grader = fakeGrader(() => ({
      writes: '%s\n {"better": "A", "reason": "kept {braces}"}\n',
    }))
    expect(await judge('input', grader, context)).toEqual({ better: 'A', reason: 'kept {braces}' })
  })

  it.each([
    ['alone', '{"better": "B", "reason": "tidier"}'],
    ['in a code block', '```json\n{"better": "B", "reason": "tidier"}\n```'],
  ])('reads the verdict from the reply of a grader that wrote no file: %s', async (_, result) => {
    const replies = running('printf %s "$1"', [JSON.stringify({ type: 'result', result })])
    expect(await judge('input', replies, context)).toEqual({ better: 'B', reason: 'tidier' })
  })

  it('fails a judgement whose grader wrote no file and replied with no verdict, keeping the reply', async () => {
    const result = 'I prefer the second.'
    const replies = running('printf %s "$1"', [JSON.stringify({ type: 'result', result })])
    const verdict = await judge('input', replies, context)
    expect(verdict).toMatchObject({ better: null, unreadable: 'failed' })
    expect(verdict.reason).toContain(`replying "${result}"`)
  })

  it('calls a verdict malformed when no object ending the file is a verdict', async () => {
    const grader = fakeGrader(() => ({ writes: '%s {"better": "maybe", "reason": "x"}' }))
    expect(await judge('input', grader, context)).toMatchObject({
      better: null,
      unreadable: 'malformed',
    })
  })

  it('fails a judgement whose grader exits non-zero, keeping its exit code and stderr', async () => {
    const verdict = await judge(
      'input',
      fakeGrader(() => ({ fails: USAGE_LIMIT })),
      context,
    )
    expect(verdict).toMatchObject({ better: null, unreadable: 'failed' })
    expect(verdict.reason).toContain('exited 1')
    expect(verdict.reason).toContain('usage limit')
  })

  it('keeps a refusal a failed grader printed to stdout, whatever it warned of on stderr', async () => {
    const grader = fakeGrader(() => ({ fails: 'WARNING: no aliases', prints: USAGE_LIMIT }))
    const { reason } = await judge('input', grader, context)
    expect(reason).toContain('usage limit')
    expect(reason).toContain('no aliases')
  })

  it('fails a judgement whose grader hangs past its timeout', async () => {
    const verdict = await judge(
      'input',
      fakeGrader(() => ({ hangs: true })),
      fakeGradingContext(undefined, SHORT_TIMEOUT_MS),
    )
    expect(verdict).toMatchObject({ better: null, unreadable: 'failed' })
    expect(verdict.reason).toMatch(/exited [1-9]/u)
  })

  it('calls a verdict malformed, not failed, when the grader finished and wrote nonsense', async () => {
    const verdict = await judge(
      'input',
      fakeGrader(() => ({ writes: 'A, I think' })),
      context,
    )
    expect(verdict).toMatchObject({ better: null, unreadable: 'malformed' })
    expect(verdict.reason).toContain('A, I think')
  })

  it('fails a judgement whose grader exits non-zero, even with a verdict file it cut short', async () => {
    const grader = fakeGrader(() => ({ writes: '{"better": "A", "rea', exitCode: 2 }))
    const verdict = await judge('input', grader, context)
    expect(verdict).toMatchObject({ better: null, unreadable: 'failed' })
    expect(verdict.reason).toContain('exited 2')
  })

  it('reports what the grader used, whether or not its verdict can be read', async () => {
    const readable = metered(fakeGrader())
    const malformed = metered(fakeGrader(() => ({ writes: 'A, I think' })))
    expect((await judgeWithUsage('input', readable, context)).usage).toEqual(USAGE)
    expect(await judgeWithUsage('input', malformed, context)).toMatchObject({
      verdict: { better: null },
      usage: USAGE,
    })
  })

  it('refuses to grade without the grader’s credential', async () => {
    const uncredentialed = { ...context, parentEnv: { PATH: Bun.env['PATH'] } }
    await expect(judge('input', fakeGrader(), uncredentialed)).rejects.toMatchObject({
      reason: 'no-credential',
    })
  })

  it('skips the harness’s skills listing, so a broken listing can’t touch the judgement', async () => {
    const grader = {
      ...fakeGrader(),
      skillsListing: {
        command: ['sh', '-c', 'exec sleep 30'],
        parse: () => {
          throw new EvalsError('command-failed', 'the listing ran')
        },
      },
    }
    expect(await judge('input', grader, context)).toMatchObject({ better: 'tie' })
  })

  it('fails a judgement whose grader can’t start, rather than stopping grading', async () => {
    const grader = {
      ...fakeGrader(),
      settle: () =>
        Promise.reject(new EvalsError('command-failed', 'claude printed no init event')),
    }
    const { verdict, usage } = await judgeWithUsage('input', grader, context)
    expect(verdict).toMatchObject({ better: null, unreadable: 'failed' })
    expect(verdict.reason).toContain('no init event')
    expect(usage).toMatchObject({ turns: 0, costUsd: null })
  })
})
