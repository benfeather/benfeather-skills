import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { gradeFixture } from '../src/grade-fixture.ts'
import { runFixture } from '../src/run-fixture.ts'
import { fakeGradingContext } from './fake-grader.ts'
import { fakeHarness } from './fake-harness.ts'
import { writeFakeRuns } from './fake-runs.ts'
import { idleHost, loadGreet, noSeal } from './harness-fixtures.ts'

let work = ''

/** Passes when the replayed diff did the task exactly where the run it is told of has a transcript. */
const FIXED_WHERE_TRANSCRIBED = `
test -d "$EVALS_RUN" || exit 1
grep -q '1:-world' greet.sh; fixed=$?
test -s "$EVALS_RUN/transcript.jsonl"; test $? = $fixed
`

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), 'evals-checks-read-run-'))
})

afterAll(async () => {
  await rm(work, { recursive: true, force: true })
})

describe('a check during a scorecard', () => {
  it('reads the folder of the run it checks, as `run` recorded it', async () => {
    const context = { ...fakeGradingContext(), seal: noSeal, host: idleHost }
    const { fixture: greet, condition } = await loadGreet()
    const checks = [{ name: 'fixed where transcribed', run: FIXED_WHERE_TRANSCRIBED }]
    const fixture = { ...greet, checks }
    const runsDir = relative(process.cwd(), work)
    await writeFakeRuns(runsDir, fixture, [{ condition: 'none', diff: '' }])
    await runFixture(
      { fixture, condition, harness: fakeHarness, tier: 'standard', effort: 'medium', runsDir },
      context,
    )
    const { scorecard } = await gradeFixture(fixture, runsDir, context)
    const rates = scorecard.cohorts.flatMap(({ conditions }) =>
      conditions.map((each) => [each.condition, each.checkPassRate]),
    )
    expect(Object.fromEntries(rates)).toEqual({ none: 1, [condition.name]: 1 })
  })
})
