import { describe, expect, it } from 'vitest'

import { EvalsError } from '../src/evals-error.ts'
import { judge } from '../src/judge.ts'
import { fakeGrader, fakeGradingContext, USAGE_LIMIT } from './fake-grader.ts'

/** A grader timeout short enough for a test: only a hanging grader gets it. */
const SHORT_TIMEOUT_MS = 200

const context = fakeGradingContext()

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
    const verdict = await judge('input', grader, context)
    expect(verdict).toMatchObject({ better: null, unreadable: 'failed' })
    expect(verdict.reason).toContain('no init event')
  })
})
