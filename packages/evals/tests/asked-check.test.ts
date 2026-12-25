import { tmpdir } from 'node:os'

import { describe, expect, it } from 'vitest'

import type { AskedCheck } from '../src/load-fixture.ts'
import { type CheckResult, runChecks } from '../src/run-checks.ts'
import { answering, type Reply, USAGE_LIMIT } from './fake-grader.ts'
import { loadGreet } from './harness-fixtures.ts'

/** A question about the reply a run left. */
const SAYS_WHY: AskedCheck = {
  name: 'the reply says why',
  of: 'REPLY.md',
  ask: ['Does it say why?'],
}

/**
 * A diff that adds files of one line each.
 *
 * @param files - Each file's line, by its path.
 * @returns The diff.
 */
function adding(files: Readonly<Record<string, string>>): string {
  return Object.entries(files)
    .map(
      ([path, line]) =>
        `diff --git a/${path} b/${path}\nnew file mode 100644\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1 @@\n+${line}\n`,
    )
    .join('')
}

/**
 * Checks a run that left some files, with a grader that gives these answers in turn.
 *
 * @param check - The asked check.
 * @param files - The run's files, a line each.
 * @param replies - The grader's answers.
 * @returns The check's result, and what the grader was given each time.
 */
async function asked(
  check: AskedCheck,
  files: Readonly<Record<string, string>>,
  replies: readonly Reply[],
): Promise<{ result: CheckResult | undefined; inputs: readonly string[] }> {
  const { fixture } = await loadGreet()
  const { context, inputs } = answering(replies)
  const run = { dir: tmpdir(), diff: adding(files), record: { harness: 'fake' } }
  const [result] = await runChecks({ ...fixture, checks: [check] }, run, context)
  return { result, inputs }
}

describe('an asked check', () => {
  it('passes when the grader, given the question and that file alone, says yes twice', async () => {
    const files = { 'REPLY.md': 'Because it was wrong.', 'NOTES.md': 'Unrelated.' }
    const { result, inputs } = await asked(SAYS_WHY, files, [{ no: [] }, { no: [] }])
    expect(result).toMatchObject({
      passed: true,
      answers: [{ question: 'Does it say why?', yes: 2, no: 0 }],
    })
    expect(inputs).toHaveLength(2)
    for (const input of inputs) {
      expect(input).toContain('Because it was wrong.')
      expect(input).toContain('Does it say why?')
      expect(input).not.toContain('Unrelated.')
    }
  })

  it.each([
    ['one odd no doesn’t fail it', [[1], [], []], true, { yes: 2, no: 1 }],
    ['one odd yes doesn’t pass it', [[], [1], [1]], false, { yes: 1, no: 2 }],
    ['two noes fail it with no third ask', [[1], [1]], false, { yes: 0, no: 2 }],
  ])('goes by the majority: %s', async (_, noes, passed, split) => {
    const replies = noes.map((no) => ({ no }))
    const { result, inputs } = await asked(SAYS_WHY, { 'REPLY.md': 'Text.' }, replies)
    expect(result).toMatchObject({ passed, answers: [split] })
    expect(inputs).toHaveLength(noes.length)
  })

  it('needs a yes to each of its questions, and says which got a no', async () => {
    const check = { ...SAYS_WHY, ask: ['Is it signed?', 'Is it dated?'] }
    const replies = [{ no: [2] }, { no: [2] }]
    const { result } = await asked(check, { 'REPLY.md': 'Text.' }, replies)
    expect(result).toMatchObject({
      passed: false,
      answers: [
        { question: 'Is it signed?', yes: 2, no: 0 },
        { question: 'Is it dated?', yes: 0, no: 2 },
      ],
    })
  })

  it('reads every file its pattern matches as one text', async () => {
    const check = { ...SAYS_WHY, of: 'issues/[0-9].md' }
    const files = { 'issues/1.md': 'First.', 'issues/2.md': 'Second.', 'issues/note.md': 'Aside.' }
    const { inputs } = await asked(check, files, [{ no: [] }, { no: [] }])
    expect(inputs[0]).toMatch(/First\.\s+Second\./u)
    expect(inputs[0]).not.toContain('Aside.')
  })

  it.each([
    ['the run left no such file', {}],
    ['the file is blank', { 'REPLY.md': ' ' }],
  ])('fails unasked when %s', async (_, files) => {
    const { result, inputs } = await asked(SAYS_WHY, files, [])
    expect(result).toMatchObject({ passed: false, answers: [], grader: null, costUsd: 0 })
    expect(inputs).toEqual([])
  })

  it('records who answered and what every ask cost', async () => {
    const replies = [
      { no: [], costUsd: 0.25 },
      { no: [1], costUsd: 0.25 },
      { no: [], costUsd: 0.5 },
    ]
    const { result } = await asked(SAYS_WHY, { 'REPLY.md': 'Text.' }, replies)
    expect(result).toMatchObject({ grader: 'fake-grader fake-standard', costUsd: 1 })
  })

  it('asks again after one ask fails, and says the cost isn’t known when an ask gave none', async () => {
    const replies = [{ fails: USAGE_LIMIT }, { no: [] }, { no: [], costUsd: 0.5 }]
    const { result } = await asked(SAYS_WHY, { 'REPLY.md': 'Text.' }, replies)
    expect(result).toMatchObject({ passed: true, answers: [{ yes: 2, no: 0 }], costUsd: null })
  })

  it.each([
    ['fails twice', [{ fails: USAGE_LIMIT }, { no: [] }, { fails: USAGE_LIMIT }], USAGE_LIMIT],
    ['answers questions it wasn’t asked', [{ no: [2] }, { no: [0] }], SAYS_WHY.name],
  ])('gives no result when the grader %s', async (_, replies, says) => {
    await expect(asked(SAYS_WHY, { 'REPLY.md': 'Text.' }, replies)).rejects.toMatchObject({
      reason: 'grader-failed',
      message: expect.stringContaining(says),
    })
  })
})
