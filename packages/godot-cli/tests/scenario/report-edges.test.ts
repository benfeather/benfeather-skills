// What scenario run's verdict says of recordings, bare failures, imports and passes it reused.
import { ToolError } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import type { ScenarioRun } from '../../src/scenario/iteration.ts'
import { judgedPlay, passedRun, scenarioText } from '../../src/scenario/report.ts'

/**
 * The message a run that played `runs` fails with.
 *
 * @param runs - What it played.
 * @param extra - The rest of its play: reused passes, an import.
 * @returns The SCENARIOS_FAILED's message.
 */
function failure(runs: readonly ScenarioRun[], extra: object = {}): string {
  try {
    judgedPlay({ runs, reused: [], ...extra })
  } catch (error) {
    if (error instanceof ToolError) return error.message
  }
  throw new Error('the run passed')
}

const recorded = {
  copy: 'host',
  path: 'a.mp4',
  duration: 4,
  size: 2_500_000,
  sheets: ['a-1.png', 'a-2.png'],
  marks: [{ at: 1.5, label: 'spawn' }],
  note: 'kept every frame',
}

it("a recording's lines give its file, length, size, sheets, marks and note, or only why it has none", () => {
  const run = { name: 'hive', iteration: 1, ok: true, copies: [], video: recorded }
  const text = scenarioText(judgedPlay({ runs: [run], reused: [] }))
  expect(text).toContain('video (host): a.mp4, 4 s, 2.5 MB; sheets: a-1.png, a-2.png')
  expect(text).toContain('marks: 1.50 s spawn')
  expect(text).toContain('kept every frame')
  const bare = { copy: 'client', marks: [], error: 'the client wrote no video', sheets: ['b.png'] }
  const failed = failure([{ ...run, ok: false, error: 'boom', video: bare }])
  expect(failed).toContain('video (client): the client wrote no video; sheet: b.png')
  expect(failed).not.toContain('marks:')
  const unsheeted = { copy: 'host', marks: [] }
  expect(scenarioText(judgedPlay({ runs: [{ ...run, video: unsheeted }], reused: [] }))).toMatch(
    /video \(host\): $/mu,
  )
})

it("a failed copy's point is its timeout, its missing tally, or failed when nothing says why", () => {
  const run = (copy: object) => ({
    name: 'hive',
    iteration: 1,
    ok: false,
    copies: [{ role: 'host', ok: false, ...copy }],
  })
  expect(failure([run({ checks: 2, timedOut: true })])).toContain('host: timed out')
  expect(failure([run({ checks: null })])).toContain('host: no tally')
  expect(failure([run({ checks: 2 })])).toContain('host: failed')
  expect(failure([{ name: 'hive', iteration: 1, ok: false }])).toMatch(/FAIL hive\b.*failed/u)
})

it('a failure after a stale import says so, and one beside a reused pass without its job names it', () => {
  const run = { name: 'hive', iteration: 1, ok: false, error: 'boom' }
  expect(failure([run], { importCache: { imported: true, classes: ['Hive'] } })).toContain(
    'The import cache was stale (classes Hive)',
  )
  const reused = [{ name: 'rig', iteration: 1, ok: true }]
  expect(failure([run], { reused })).toContain('passed on this tree before: rig;')
})

it('a passed copy without a tally keeps null for its checks and log', () => {
  const run = passedRun({
    name: 'hive',
    iteration: 1,
    ok: true,
    copies: [{ role: 'host', ok: true }],
  })
  expect(run.copies).toEqual([{ role: 'host', ok: true, checks: null, log: null }])
})
