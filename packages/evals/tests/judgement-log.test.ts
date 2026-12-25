import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { GraderUsage } from '../src/grader-answer.ts'
import { GRADER_EFFORT, type Verdict } from '../src/judge.ts'
import { type JudgementKey, openJudgementLog } from '../src/judgement-log.ts'
import { parseJsonLines } from '../src/transcript.ts'

const KEY: JudgementKey = { grader: 'fake model', a: 'run-1', b: 'run-2', input: 'input' }

const VERDICT: Verdict = { better: 'A', reason: 'tidier' }

const USAGE: GraderUsage = {
  turns: 1,
  tokens: { input: 10, output: 20, cacheRead: 0, cacheWrite: 0 },
  costUsd: 0.05,
}

let work = ''

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), 'evals-log-'))
})

afterAll(async () => {
  await rm(work, { recursive: true, force: true })
})

/**
 * Records one judgement, then rewrites the effort the log's file holds for it.
 *
 * @param name - The log's file name, under the test's work folder.
 * @param effort - The JSON to hold in place of the effort's field, comma included.
 * @returns The log, opened again.
 */
async function reopened(name: string, effort: string) {
  const file = join(work, name)
  await (
    await openJudgementLog(file, 'registration')
  ).record(KEY, { verdict: VERDICT, usage: USAGE })
  const text = await readFile(file, 'utf8')
  await writeFile(file, text.replace(`"effort":${JSON.stringify(GRADER_EFFORT)},`, effort))
  return openJudgementLog(file, 'registration')
}

describe('the judgement log’s usage', () => {
  it('is recorded with each judgement', async () => {
    const file = join(work, 'usage.jsonl')
    await (
      await openJudgementLog(file, 'registration')
    ).record(KEY, {
      verdict: VERDICT,
      usage: USAGE,
    })
    expect(parseJsonLines(await readFile(file, 'utf8'))).toEqual([
      expect.objectContaining({ verdict: VERDICT, usage: USAGE }),
    ])
  })

  it('may be missing, as from every judgement recorded before it was kept', async () => {
    const name = 'without-usage.jsonl'
    const file = join(work, name)
    await reopened(name, '')
    const text = await readFile(file, 'utf8')
    await writeFile(file, text.replace(`,"usage":${JSON.stringify(USAGE)}`, ''))
    expect(await readFile(file, 'utf8')).not.toContain('usage')
    expect((await openJudgementLog(file, 'registration')).recall(KEY)).toEqual(VERDICT)
  })
})

describe('the judgement log’s effort', () => {
  it('is recorded with each judgement', async () => {
    const file = join(work, 'recorded.jsonl')
    await (
      await openJudgementLog(file, 'registration')
    ).record(KEY, { verdict: VERDICT, usage: USAGE })
    expect(parseJsonLines(await readFile(file, 'utf8'))).toEqual([
      expect.objectContaining({ grader: KEY.grader, effort: GRADER_EFFORT, verdict: VERDICT }),
    ])
  })

  it('reuses a judgement recorded before the field existed', async () => {
    expect((await reopened('older.jsonl', '')).recall(KEY)).toEqual(VERDICT)
  })

  it('asks again for a judgement made at another effort', async () => {
    expect((await reopened('another.jsonl', '"effort":"another",')).recall(KEY)).toBeUndefined()
  })
})
