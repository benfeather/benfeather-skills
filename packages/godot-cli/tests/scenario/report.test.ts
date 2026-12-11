import { ToolError } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'
import { z } from 'zod'

import type { ScenarioRun } from '../../src/scenario/iteration.ts'
import { judgedPlay, passedRun, scenarioText, type Chosen } from '../../src/scenario/report.ts'
import type { Selected } from '../../src/scenario/run-selection.ts'
import { softwareStallLimits } from '../../src/scenario/software-stall-limits.ts'
import { verdictLine } from '../../src/verdict/verdict-line.ts'

/**
 * The verdict of a run that played `runs`, as scenario run returns it.
 * @param runs - The runs.
 * @param extra - The extra.
 * @returns The verdict of a run that played `runs`, as scenario run returns it.
 */
const judged = (runs: readonly ScenarioRun[], extra: object = {}) =>
  judgedPlay({ runs, reused: [], ...extra })

/**
 * The SCENARIOS_FAILED a run that played `runs`, and returned the passes `reused`, fails with.
 * @param runs - The runs.
 * @param reused - The reused.
 * @param chosen - The chosen.
 * @returns The SCENARIOS_FAILED a run that played `runs`, and returned the passes `reused`, fails
 *   with.
 */
function failure(
  runs: readonly ScenarioRun[],
  reused: readonly ScenarioRun[] = [],
  chosen: Chosen = {},
): ToolError {
  try {
    judgedPlay({ runs, reused }, chosen)
  } catch (error) {
    if (error instanceof ToolError) return error
  }
  throw new Error('the run passed')
}

it('a run that played a random seed names it, and its failure says how to replay it', () => {
  const error = failure([
    { name: 'hive', iteration: 1, seed: 7, ok: true, copies: [] },
    {
      name: 'hive',
      iteration: 2,
      seed: 3845876234,
      ok: false,
      copies: [{ role: 'host', ok: false, checks: 3, failures: 1, log: 'h.log', errors: [] }],
    },
  ])
  expect(error.code).toBe('SCENARIOS_FAILED')
  expect(error.message).toMatch(/^1 of 2 scenario runs passed; FAIL hive #2 \(seed 3845876234\)/u)
  expect(error.message).toContain('hive (seed 7)')
  expect(error.message).toContain('replay: godot-cli scenario run hive --seed 3845876234')
})

function copy(role: string, ok: boolean) {
  return {
    role,
    ok,
    exitCode: ok ? 0 : 1,
    timedOut: false,
    checks: 10,
    failures: ok ? 0 : 1,
    log: `/somewhere/long/.tmp/godot-cli/jobs/job-id/scenarios/${role}.log`,
    errors: ok ? [] : ['Scenario: FAIL the thing happens'],
  }
}

it('a failure names each scenario it reused rather than played, with its job, and both verdicts carry what the change picked', () => {
  const selected: Selected = { line: '2 of 3', why: { rig: ['loads'], areas: ['smoke'] } }
  const reused = { name: 'rig', iteration: 1, ok: true, copies: [], reused: 'job-17' }
  const broken = { name: 'areas', iteration: 1, ok: false, copies: [copy('host', false)] }
  const error = failure([broken], [reused], { selected })
  expect(error.message).toMatch(/\brig\b.*job-17/u)
  expect(error.details).toMatchObject({ reused: { rig: 'job-17' }, selected })
  const passed = judgedPlay({ runs: [], reused: [reused] }, { selected })
  expect(passed.selected).toEqual(selected)
  const line = scenarioText(passed)
    .split('\n')
    .find((text) => text.startsWith('PASS'))
  expect(line).toMatch(/rig.*job-17.*loads/u)
})

it("a failed batch's failure gives each failed run in full and each pass by name only", () => {
  const passed = Array.from({ length: 22 }, (_, i) => ({
    name: `scenario_${i}`,
    iteration: 1,
    ok: true,
    copies: [copy('host', true), copy('client', true)],
  }))
  const broken = {
    name: 'broken',
    iteration: 1,
    ok: false,
    copies: [copy('host', false), copy('client', true)],
  }
  const error = failure([...passed, broken])
  expect(error.message).toContain('FAIL broken: host: Scenario: FAIL the thing happens')
  expect(error.message).toContain('host.log')
  expect(error.message).toContain('replay: godot-cli scenario run broken')
  expect(error.message).not.toContain('client.log')
  expect(error.details).toMatchObject({ verdict: { outcome: 'failed' } })
  expect(error.message.length).toBeLessThan(1500)
})

it("a passed run keeps only its copies' roles, check counts and logs", () => {
  const errors = Array.from({ length: 12 }, (_, i) => `drive.gd: a long line ${i} `.repeat(20))
  const run = {
    name: 'smoke',
    iteration: 1,
    ok: true,
    copies: [
      {
        role: 'host',
        ok: true,
        exitCode: 0,
        timedOut: false,
        checks: 9,
        failures: 0,
        log: 'h.log',
        errors,
      },
      {
        role: 'client',
        ok: true,
        exitCode: 0,
        timedOut: false,
        checks: 4,
        failures: 0,
        log: 'c.log',
        errors,
      },
    ],
  }
  expect(passedRun(run)).toEqual({
    name: 'smoke',
    iteration: 1,
    ok: true,
    copies: [
      { role: 'host', ok: true, checks: 9, log: 'h.log' },
      { role: 'client', ok: true, checks: 4, log: 'c.log' },
    ],
  })
  expect(JSON.stringify(passedRun(run)).length).toBeLessThan(200)
})

it('a pass prints its tally line, then each run and its copies; the tally reads it from a pass or a failure', () => {
  const run = {
    name: 'smoke',
    iteration: 2,
    ok: true,
    copies: [{ role: 'host', ok: true, checks: 3 }],
  }
  const pass = judged([run], { importCache: { imported: true, classes: ['Hive'] } })
  expect(scenarioText(pass)).toBe(
    '1 of 1 scenario runs passed; ok smoke #2\nimported the stale import cache first (classes Hive)\nPASS  smoke #2  host 3 checks',
  )
  expect(scenarioText([{ name: 'smoke' }])).toContain('smoke')
  expect(verdictLine({ ok: true, data: pass, error: null })).toContain('smoke #2')
  const error = failure([{ ...run, ok: false, error: 'boom' }])
  const { code, message, details } = error
  const reported = { ok: false, data: null, error: { code, message, details, retryable: false } }
  expect(verdictLine(reported)).toMatch(/^0 of 1 scenario runs passed; FAIL smoke #2/u)
  expect(verdictLine({ ...reported, error: { ...reported.error, details: null } })).toBeNull()
})

it('a failed copy says why: no check ran, failures, a timeout, an exit code or no tally', () => {
  const error = failure([
    {
      name: 'hive',
      iteration: 1,
      ok: false,
      copies: [
        { role: 'host', ok: false, checks: 4, failures: 2, exitCode: 1, log: 'h.log' },
        { role: 'early1', ok: false, checks: null, timedOut: true, error: 'gone' },
        { role: 'client', ok: false, checks: null },
        { role: 'early2', ok: false, stopped: 'stopped after host failed' },
      ],
    },
    { name: 'nest', iteration: 1, ok: false, copies: [{ role: 'host', ok: false, checks: 0 }] },
  ])
  expect(error.message).toContain('host 4 checks (2 failures, exit 1)')
  expect(error.message).toContain('early1 ? checks (timed out)')
  expect(error.message).toContain('client ? checks (no tally)')
  expect(error.message).toContain('early2 stopped after host failed')
  expect(error.message).toContain('early1: gone')
  expect(error.message).toContain('FAIL nest: host: no check ran')
})

it('a run names how it drew, and the option that picked it, in its line and the tally', () => {
  const run = {
    name: 'rig',
    iteration: 1,
    seed: 4,
    render: 'software for --out',
    ok: true,
    copies: [{ role: 'host', ok: true, checks: 1 }],
  }
  const pass = judged([run])
  expect(scenarioText(pass)).toContain('PASS  rig (software for --out, seed 4)  host 1 checks')
  expect(pass.verdict.line).toContain('rig (software for --out, seed 4)')
  expect(failure([{ ...run, ok: false, render: 'headless' }]).message).toContain(
    'FAIL rig (headless, seed 4)',
  )
})

it('a pass names the folder its shots were saved in', () => {
  const shots = '/repo/.tmp/scenarios/look/2026-11-19T10-00-00-000Z'
  const run = { name: 'look', iteration: 1, ok: true, shots, copies: [] }
  expect(scenarioText(judged([run]))).toContain(shots)
})

it("a run's warning is printed under it", () => {
  const warning = 'took no shots: --no-shots played it headless'
  const text = scenarioText(judged([{ name: 'look', iteration: 1, ok: true, warning }]))
  expect(text).toContain(warning)
  expect(passedRun({ name: 'look', iteration: 1, ok: true, warning }).warning).toBe(warning)
})

it('a run that played nothing it was named fails; one a change selected nothing for says why', () => {
  expect(failure([]).message).toMatch(/^nothing ran/u)
  const why = 'no check scenario to play, the change reaches none'
  expect(judgedPlay({ runs: [], reused: [] }, { nothingToRun: why }).verdict).toEqual({
    outcome: 'nothing ran',
    line: `nothing ran: ${why}`,
  })
})

/**
 * The failure of the one case a run that played `run` fails with.
 * @param run - The run.
 * @returns The failure of the one case a run that played `run` fails with.
 */
function failed(run: ScenarioRun): { message: string; failure: Record<string, unknown> } {
  const error = failure([run])
  const { cases } = z
    .looseObject({ cases: z.array(z.looseObject({ failure: z.record(z.string(), z.unknown()) })) })
    .parse(error.details)
  return { message: error.message, failure: cases[0]?.failure ?? {} }
}

const timedOut = { role: 'host', ok: false, timedOut: true, exitCode: 137, checks: null }

it('a run stopped at its budget or timeout carries its time, the limit and which, and its text renders them, its time once', () => {
  const budget = failed({
    name: 'arena',
    iteration: 1,
    ok: false,
    seconds: 31,
    timeout: 30,
    budget: 'check',
    copies: [timedOut],
  })
  expect(budget.failure).toMatchObject({
    point: expect.stringContaining('check budget') as unknown,
    measured: '31 s',
    bound: expect.stringContaining('30 s') as unknown,
  })
  expect(budget.message).toContain(`31 s against ${String(budget.failure['bound'])}`)
  const line = budget.message.split('\n').find((text) => text.startsWith('FAIL arena'))
  expect(line?.match(/\b31 s\b/gu)).toHaveLength(1)
  const plain = failed({
    name: 'arena',
    iteration: 1,
    ok: false,
    seconds: 482,
    timeout: 480,
    copies: [timedOut],
  })
  expect(plain.failure).toMatchObject({
    point: expect.stringContaining('timed out') as unknown,
    measured: '482 s',
    bound: expect.stringContaining('480 s') as unknown,
  })
})

it('a run stopped for a software stall carries the frame or sum, its limit and when, and its text renders them', () => {
  const { hitchMs, totalMs } = softwareStallLimits
  const run = { name: 'arena', iteration: 1, ok: false, seconds: 40, timeout: 480 }
  const frame = failed({
    ...run,
    stall: { role: 'host', kind: 'frame', ms: hitchMs + 15_000, at: 12.3 },
  })
  expect(frame.failure).toMatchObject({
    point: expect.stringContaining('host') as unknown,
    measured: `${(hitchMs + 15_000) / 1000} s`,
    bound: expect.stringContaining(`${hitchMs / 1000} s`) as unknown,
    at: '12.3 s',
  })
  expect(frame.message).toContain(`${(hitchMs + 15_000) / 1000} s against`)
  expect(frame.message).toContain('--render gpu')
  const sum = failed({ ...run, stall: { role: 'client', kind: 'sum', ms: totalMs + 5000, at: 40 } })
  expect(sum.failure).toMatchObject({
    point: expect.stringContaining('client') as unknown,
    measured: `${(totalMs + 5000) / 1000} s`,
    bound: expect.stringContaining(`${totalMs / 1000} s`) as unknown,
    at: '40 s',
  })
})
