// The wall-time budgets: scenario run stops a check's copies at the profile's scenarios.checkBudget,
// and a shot scenario's at its scenarios.shotBudget, and fails it, saying how to bring it under; a
// sweep has none.
import { chmodSync } from 'node:fs'
import { join } from 'node:path'

import { ownEnv } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'
import { z } from 'zod'

import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { defined, inNamespace, useFixtures } from '../support/fixtures.ts'

await loadOperations()

const setup = useFixtures()

/**
 * A fixture with a check and a sweep, each with and without its own timeout, a shot scenario, and a
 * profile.
 * @param profile - The profile.
 * @returns A fixture with a check and a sweep, each with and without its own timeout, a shot
 *   scenario, and a profile.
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
      shotSet: { ...recipe, script, shots: true, sweep: true },
    }),
    'godot-cli.json': JSON.stringify({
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
  Array.from(
    { length: count },
    () => expect.not.objectContaining({ budget: expect.anything() as unknown }) as unknown,
  )

it('a check is held to the 30 s budget, a shot scenario to the 90 s one; a sweep and --timeout to neither', async () => {
  const f = budgeted()
  const names = ['check', 'quick', 'long', 'sweep']
  const plans = await execute('scenario run', { names, plan: true }, f.ws.root)
  expect(plans.data).toMatchObject([
    { name: 'check', timeout: 30, budget: 'check' },
    { name: 'quick', timeout: 30, budget: 'check' },
    { name: 'long', timeout: 30, budget: 'check' },
    { name: 'sweep', timeout: 1800 },
  ])
  expect(
    z.array(z.looseObject({ budget: z.unknown().optional() })).parse(plans.data)[3]?.budget,
  ).toBeUndefined()
  const timed = await execute('scenario run', { names, plan: true, timeout: 300 }, f.ws.root)
  expect(timed.data).toEqual(unbudgeted(names.length))
  expect(timed.data).toMatchObject(names.map(() => ({ timeout: 300 })))
  // A drawn run holds the GPU while it plays: a shot scenario has a budget of its own.
  const shot = await execute('scenario run', { names: ['shot'], plan: true }, f.ws.root)
  expect(shot.data).toMatchObject([{ timeout: 90, budget: 'shots' }])
  // A shot set a human judges is a sweep, which merge plays only given --sweeps: no budget.
  const shotSet = await execute('scenario run', { names: ['shotSet'], plan: true }, f.ws.root)
  expect(shotSet.data).toMatchObject([{ timeout: 480 }])
  expect(shotSet.data).toEqual(unbudgeted(1))
})

it("the profile's scenarios.checkBudget and shotBudget set the budgets", async () => {
  const f = budgeted({ checkBudget: 90, shotBudget: 120 })
  const shot = await execute('scenario run', { names: ['shot'], plan: true }, f.ws.root)
  expect(shot.data).toMatchObject([{ timeout: 120, budget: 'shots' }])
  const plans = await execute('scenario run', { names: ['check', 'quick'], plan: true }, f.ws.root)
  expect(plans.data).toMatchObject([
    { name: 'check', timeout: 90, budget: 'check' },
    { timeout: 60 },
  ])
  expect(
    z.array(z.looseObject({ budget: z.unknown().optional() })).parse(plans.data)[1]?.budget,
  ).toBeUndefined()
})

inNamespace(
  'a check stopped at its budget fails, saying to play it faster or mark it a sweep',
  async () => {
    const f = budgeted({ checkBudget: 1 })
    const engine = join(f.ws.root, '.tmp/godot')
    f.write('.tmp/godot', '#!/bin/sh\nsleep 5\necho "Scenario: 1 checks, 0 failures"\n')
    chmodSync(engine, 0o755)
    ownEnv()['GODOT'] = engine
    try {
      const result = await execute('scenario run', { names: ['check'] }, f.ws.root)
      expect(result.error?.code).toBe('SCENARIOS_FAILED')
      const { message } = defined(result.error)
      expect(message).toMatch(/check budget: \d+ s against 1 s/u)
      expect(result.error?.details).toMatchObject({
        cases: [{ failure: { measured: expect.stringMatching(/^\d+ s$/u) as unknown } }],
      })
      expect(message).toContain('--speed 8')
      expect(message).toContain('sweep')
      expect(message).toContain('replay: godot-cli scenario run check')
    } finally {
      delete ownEnv()['GODOT']
    }
  },
)

it('a shot scenario stopped at its budget is told to split, play faster, or become a sweep', async () => {
  const { overBudget } = await import('../../src/scenario/plan.ts')
  const message = overBudget('casing', 'shots')
  expect(message).toContain('budget of a shot scenario (scenarios.shotBudget)')
  expect(message).toContain('split it')
  expect(message).toContain('sweep: true')
  expect(overBudget('check', 'check')).toContain('scenarios.checkBudget')
})
