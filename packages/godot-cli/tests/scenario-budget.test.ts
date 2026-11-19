// The wall-time budget of a check scenario: scenario run stops a check's copies at the profile's
// scenarios.checkBudget and fails it, saying how to bring it under; a sweep has none.
import '../src/operations/index.ts'
import { chmodSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { execute } from '../src/core/operations.ts'
import { isolation, useFixtures, defined } from './fixtures.ts'

const setup = useFixtures()

/**
 * A fixture with a check and a sweep, each with and without its own timeout, a shot scenario, and a
 * profile.
 */
function budgeted(profile: Readonly<Record<string, unknown>> = {}) {
  const recipe = { args: [], alone: true, early: 0, late: null, lateWait: 1 }
  const script = 'tests/scenarios/a.gd'
  return setup({
    'project.godot': '[application]\n',
    'tests/scenarios/drive.gd': 'extends SceneTree\n',
    'tests/scenarios/a.gd': 'extends Node\n',
    'tests/scenarios/recipes.json': JSON.stringify({
      check: { ...recipe, script },
      quick: { ...recipe, script, timeout: 60 },
      long: { ...recipe, script, timeout: 900 },
      sweep: { ...recipe, script, timeout: 1800, sweep: true },
      shot: { ...recipe, script, shots: true },
    }),
    'godot-dev.json': JSON.stringify({
      version: 1,
      devShell: 'none',
      scenarios: {
        manifest: 'tests/scenarios/recipes.json',
        runner: 'tests/scenarios/drive.gd',
        ...profile,
      },
    }),
  })
}

const unbudgeted = (count: number) =>
  Array.from({ length: count }, () => expect.not.objectContaining({ budget: true }) as unknown)

it('a check is held to the 30 s budget; a sweep, --timeout and a shot scenario are not', async () => {
  const f = budgeted()
  const names = ['check', 'quick', 'long', 'sweep']
  const plans = await execute('scenario run', { names, plan: true }, f.ws.root)
  expect(plans.data).toMatchObject([
    { name: 'check', timeout: 30, budget: true },
    { name: 'quick', timeout: 30, budget: true },
    { name: 'long', timeout: 30, budget: true },
    { name: 'sweep', timeout: 1800 },
  ])
  expect((plans.data as { budget?: true }[])[3]?.budget).toBeUndefined()
  const timed = await execute('scenario run', { names, plan: true, timeout: 300 }, f.ws.root)
  expect(timed.data).toEqual(unbudgeted(names.length))
  expect(timed.data).toMatchObject(names.map(() => ({ timeout: 300 })))
  // It saves its shots in a folder of its own, for a human to judge: never a check's budget.
  const shot = await execute('scenario run', { names: ['shot'], plan: true }, f.ws.root)
  expect(shot.data).toMatchObject([{ timeout: 480 }])
  expect(shot.data).toEqual(unbudgeted(1))
})

it("the profile's scenarios.checkBudget sets the budget", async () => {
  const f = budgeted({ checkBudget: 90 })
  const plans = await execute('scenario run', { names: ['check', 'quick'], plan: true }, f.ws.root)
  expect(plans.data).toMatchObject([{ name: 'check', timeout: 90, budget: true }, { timeout: 60 }])
  expect((plans.data as { budget?: true }[])[1]?.budget).toBeUndefined()
})

it.skipIf(!isolation)(
  'a check stopped at its budget fails, saying to play it faster or mark it a sweep',
  async () => {
    const f = budgeted({ checkBudget: 1 })
    const engine = join(f.ws.root, '.tmp/godot')
    f.write('.tmp/godot', '#!/bin/sh\nsleep 5\necho "Scenario: 1 checks, 0 failures"\n')
    chmodSync(engine, 0o755)
    process.env['GODOT'] = engine
    try {
      const result = await execute('scenario run', { names: ['check'] }, f.ws.root)
      expect(result.error?.code).toBe('SCENARIOS_FAILED')
      const [run] = defined(result.error).details as { error: string }[]
      expect(run?.error).toContain('the 1 s budget of a check scenario')
      expect(run?.error).toContain('--speed 8')
      expect(run?.error).toContain('sweep')
    } finally {
      delete process.env['GODOT']
    }
  },
  30_000,
)
