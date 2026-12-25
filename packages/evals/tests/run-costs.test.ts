import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { gradeFixture } from '../src/grade-fixture.ts'
import type { Fixture } from '../src/load-fixture.ts'
import { fakeGrader, fakeGradingContext, inProcessExec } from './fake-grader.ts'
import { type FakeRun, writeFakeRuns } from './fake-runs.ts'
import { loadGreet } from './harness-fixtures.ts'

let work = ''
let fixture: Fixture | undefined

/**
 * A change that adds one line to a file.
 *
 * @param file - The file.
 * @param line - The line.
 * @returns The diff.
 */
function adds(file: string, line: string): string {
  return `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n@@ -1 +1,2 @@\n Kept words that were there.\n+${line}\n`
}

/** Three words of prose. */
const PROSE = adds('spec.md', 'Three more words')

/**
 * Grades runs of `none` and `mine`.
 *
 * @param name - Their folder, under the test's work folder.
 * @param none - The runs of `none`.
 * @param mine - Those of `mine`.
 * @returns Each condition's summary, and the report.
 */
async function graded(name: string, none: readonly RunCost[], mine: readonly RunCost[]) {
  const runsDir = join(work, name)
  await writeFakeRuns(runsDir, fixture!, [
    ...none.map((run) => ({ condition: 'none', ...run })),
    ...mine.map((run) => ({ condition: 'mine', ...run })),
  ])
  const context = fakeGradingContext(() => fakeGrader(), undefined, inProcessExec)
  const { scorecard, report } = await gradeFixture(fixture!, runsDir, context)
  const [one, other] = scorecard.cohorts[0]!.conditions
  return { none: one!, mine: other!, report }
}

type RunCost = Pick<FakeRun, 'diff' | 'costUsd'>

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), 'evals-run-costs-'))
  ;({ fixture } = await loadGreet())
})

afterAll(async () => {
  await rm(work, { recursive: true, force: true })
})

describe('what a scorecard says a condition’s runs cost', () => {
  it('gives each condition its median run’s cost, and a dash when a run has none', async () => {
    const costs = [0.1, 0.9, 0.2].map((costUsd) => ({ diff: PROSE, costUsd }))
    const { none, mine, report } = await graded('cost', costs, [...costs.slice(1), { diff: PROSE }])
    expect(none.medianCostUsd).toBe(0.2)
    expect(mine.medianCostUsd).toBeNull()
    expect(report).toMatch(/^\| none \|.* \$0\.20 \|/mu)
    expect(report).not.toMatch(/^\| mine \|.*\$/mu)
  })

  it('sets a condition’s cost against the other’s in its verdict', async () => {
    const at = (costUsd: number): RunCost[] => [1, 2, 3].map(() => ({ diff: PROSE, costUsd }))
    const { report } = await graded('verdict', at(0.08), at(0.23))
    expect(report).toMatch(/^- mine: .*\$0\.23 a run against \$0\.08/mu)
  })
})

describe('the size of what a condition’s runs wrote', () => {
  it('counts the words they added to prose', async () => {
    const longer = PROSE + adds('notes.txt', 'and two')
    const { none, report } = await graded(
      'prose',
      [{ diff: PROSE }, { diff: longer }, { diff: longer }],
      [{ diff: PROSE }],
    )
    expect(none.medianProductWords).toBe(5)
    expect(report).toMatch(/^\| mine \|.* 3 \|/mu)
  })

  it('leaves out an agent’s notes, and data beside the prose', async () => {
    const beside = adds('.agents/log.md', 'my own notes') + adds('index.json', '"one two"')
    const { none } = await graded('beside', [{ diff: PROSE + beside }], [{ diff: PROSE }])
    expect(none.medianProductWords).toBe(3)
  })

  it('gives none when a run changed code, or no run wrote prose', async () => {
    const code = PROSE + adds('greet.sh', 'echo hello')
    const { none, mine } = await graded(
      'code',
      [{ diff: PROSE }, { diff: code }],
      [{ diff: adds('index.json', '{}') }],
    )
    expect(none.medianProductWords).toBeNull()
    expect(mine.medianProductWords).toBeNull()
  })
})
