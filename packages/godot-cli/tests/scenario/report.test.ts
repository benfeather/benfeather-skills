import { expect, it } from 'vitest'

import { failureSteps, passedRun, scenarioTally, scenarioText } from '../../src/scenario/report.ts'
import { defined } from '../support/fixtures.ts'

it('a run that played a random seed names it, and its failure says how to replay it', () => {
  const steps = failureSteps([
    { name: 'hive', iteration: 1, seed: 7, ok: true, copies: [] },
    {
      name: 'hive',
      iteration: 2,
      seed: 3845876234,
      ok: false,
      copies: [{ role: 'host', ok: false, checks: 3, failures: 1, log: 'h.log', errors: [] }],
    },
  ]) as Record<string, unknown>[]
  expect(steps[0]).toMatchObject({ step: 'hive (seed 7)  ', ok: true, seed: 7 })
  expect(steps[1]).toMatchObject({ step: 'hive #2 (seed 3845876234)', ok: false })
  expect(defined(steps[1])['error']).toContain(
    'replay: godot-dev scenario run hive -- --seed 3845876234',
  )
})

function copy(role: string, ok: boolean) {
  return {
    role,
    ok,
    exitCode: ok ? 0 : 1,
    timedOut: false,
    checks: 10,
    failures: ok ? 0 : 1,
    log: `/somewhere/long/.tmp/godot-dev/jobs/job-id/scenarios/${role}.log`,
    errors: ok ? [] : ['Scenario: FAIL the thing happens'],
  }
}

it("a failed batch's details give the failed runs in full and each pass as a short line", () => {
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
  const steps = failureSteps([...passed, broken]) as Record<string, unknown>[]
  expect(steps[0]).toEqual({
    step: 'scenario_0  host 10 checks, client 10 checks',
    ok: true,
    name: 'scenario_0',
    iteration: 1,
  })
  expect(steps.at(-1)).toMatchObject({ step: 'broken', ok: false, data: broken })
  expect(defined(steps.at(-1))['error']).toContain('Scenario: FAIL the thing happens')
  expect(defined(steps.at(-1))['error']).toContain('host.log')
  expect(JSON.stringify(steps).length).toBeLessThan(3000)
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

it('a pass prints each run and its copies, and the tally counts runs from a pass or a failure', () => {
  const run = {
    name: 'smoke',
    iteration: 2,
    ok: true,
    copies: [{ role: 'host', ok: true, checks: 3 }],
  }
  expect(scenarioText({ runs: [run], importCache: { imported: true, classes: ['Hive'] } })).toBe(
    'imported the stale import cache first (classes Hive)\nPASS  smoke #2  host 3 checks',
  )
  expect(scenarioText([{ name: 'smoke' }])).toContain('smoke')
  const pass = { ok: true, data: { runs: [run] }, error: null }
  expect(scenarioTally(pass)).toContain('smoke #2')
  const details = failureSteps([{ ...run, ok: false, error: 'boom' }])
  const failure = {
    ok: false,
    data: null,
    error: { code: 'SCENARIOS_FAILED', message: '', details, retryable: false },
  }
  expect(scenarioTally(failure)).toContain('smoke #2')
  expect(scenarioTally({ ...failure, error: { ...failure.error, code: 'OTHER' } })).toBeNull()
})

it("a failed copy's summary says why: failures, a timeout, an exit code or no tally", () => {
  const steps = failureSteps([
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
  ]) as { error: string }[]
  expect(defined(steps[0]).error).toContain('host 4 checks (2 failures, exit 1)')
  expect(defined(steps[0]).error).toContain('early1 ? checks (timed out)')
  expect(defined(steps[0]).error).toContain('client ? checks (no tally)')
  expect(defined(steps[0]).error).toContain('early2 stopped after host failed')
  expect(defined(steps[0]).error).toContain('early1: gone')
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
  expect(scenarioText({ runs: [run] })).toBe(
    'PASS  rig (software for --out, seed 4)  host 1 checks',
  )
  expect(scenarioTally({ ok: true, data: { runs: [run] }, error: null })).toContain(
    'rig #1 (seed 4) (software for --out)',
  )
  const steps = failureSteps([{ ...run, ok: false, render: 'headless' }])
  expect(steps[0]).toMatchObject({ step: 'rig (headless, seed 4)' })
})

it('a pass names the folder its shots were saved in', () => {
  const shots = '/repo/.tmp/scenarios/look/2026-11-19T10-00-00-000Z'
  const run = { name: 'look', iteration: 1, ok: true, shots, copies: [] }
  expect(scenarioText({ runs: [passedRun(run)] })).toContain(shots)
})

it("a run's warning is printed under it", () => {
  const warning = 'took no shots: --no-shots played it headless'
  const text = scenarioText({ runs: [{ name: 'look', iteration: 1, ok: true, warning }] })
  expect(text).toContain(warning)
  expect(passedRun({ name: 'look', iteration: 1, ok: true, warning }).warning).toBe(warning)
})
