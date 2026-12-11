// The profile's scenarios.pacing: a recipe played alone steps its copy with --fixed-fps, at
// drawnFps when it draws and headlessFps headless; a recipe with copies that the pipeline plays
// passes the game's speed flag or says it needs real time.
import { expect, it } from 'vitest'
import { z } from 'zod'

import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { useFixtures } from '../support/fixtures.ts'

await loadOperations()

const setup = useFixtures()

const recipe = { args: [], alone: true, early: 0, late: null, lateWait: 1 }
const script = 'tests/scenarios/a.gd'

/**
 * A checkout whose manifest holds `recipes`, its profile's scenarios block extended by `profile`.
 * @param recipes - The recipes.
 * @param profile - The profile.
 * @returns A checkout whose manifest holds `recipes`, its profile's scenarios block extended by
 *   `profile`.
 */
function paced(recipes: Readonly<Record<string, unknown>>, profile: Readonly<object> = {}) {
  return setup({
    'project.godot': '[application]\n',
    'tests/scenarios/drive.gd': 'extends SceneTree\n',
    'tests/scenarios/a.gd': 'extends Node\n',
    'tests/scenarios/recipes.json': JSON.stringify(recipes),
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

const alone = {
  headless: { ...recipe, script },
  drawn: { ...recipe, script, shots: true },
  own: { ...recipe, script, shots: true, fixedFps: 60 },
  timed: { ...recipe, script, render: 'gpu', timed: true, sweep: true },
  clock: { ...recipe, script, realTime: true },
  copies: { ...recipe, script, alone: false, args: ['--speed', '8'] },
}

/**
 * Each plan's step, by name, for a --plan run of `names`.
 * @param root - The root folder.
 * @param names - The names.
 * @param extra - The extra.
 * @returns Each plan's step, by name, for a.
 */
async function steps(root: string, names: readonly string[], extra: Readonly<object> = {}) {
  const planned = await execute('scenario run', { names, plan: true, ...extra }, root)
  expect(planned.error).toBeNull()
  return Object.fromEntries(
    z
      .array(z.looseObject({ name: z.string(), stepFps: z.number().optional() }))
      .parse(planned.data)
      .map((plan) => [plan.name, plan.stepFps]),
  )
}

it('under pacing, a recipe played alone steps at the drawn or headless rate; timed, realTime and copies play at real time', async () => {
  const f = paced(alone, { pacing: {} })
  expect(await steps(f.ws.root, Object.keys(alone))).toEqual({
    headless: 60,
    drawn: 20,
    own: 60,
    timed: undefined,
    clock: undefined,
    copies: undefined,
  })
  const tuned = paced(alone, { pacing: { drawnFps: 15, headlessFps: 120 } })
  expect(await steps(tuned.ws.root, ['headless', 'drawn'])).toEqual({ headless: 120, drawn: 15 })
})

it("without pacing only a recipe's own fixedFps steps it, and the run's own --fixed-fps wins", async () => {
  const f = paced(alone)
  expect(await steps(f.ws.root, ['headless', 'drawn', 'own'])).toEqual({
    headless: undefined,
    drawn: undefined,
    own: 60,
  })
  const asked = { godotArgs: ['--fixed-fps', '10'] }
  expect(await steps(f.ws.root, ['own'], asked)).toEqual({ own: undefined })
})

it('with a speed flag, a check or shot recipe with copies must pass it or say realTime', async () => {
  const pacing = { pacing: { speedFlag: '--speed' } }
  const copies = { ...recipe, script, alone: false }
  const f = paced(
    {
      slow: copies,
      fast: { ...copies, args: ['--seed', '1', '--speed', '8'] },
      // A flag that doesn't speed the copies up passes no more than none.
      one: { ...copies, args: ['--speed', '1'] },
      tenth: { ...copies, args: ['--speed', '0.1'] },
      bare: { ...copies, args: ['--seed', '1', '--speed'] },
      clock: { ...copies, realTime: true },
      timed: { ...copies, timed: true },
      sweep: { ...copies, sweep: true },
      solo: { ...recipe, script },
    },
    pacing,
  )
  const listed = await execute('scenario list', {}, f.ws.root)
  expect(listed.error?.code).toBe('SCENARIO_INVALID')
  expect(listed.error?.message).toContain('slow plays its copies at real time: give it --speed K')
  for (const name of ['one', 'tenth', 'bare'])
    expect(listed.error?.message).toContain(`${name} plays`)
  expect(listed.error?.message).not.toMatch(/\b(fast|clock|timed|sweep|solo) plays/u)
  // Without a speed flag there is no such rule.
  expect(
    (await execute('scenario list', {}, paced({ slow: copies }, { pacing: {} }).ws.root)).error,
  ).toBeNull()
  const fine = paced({ fast: { ...copies, args: ['--speed', '8'] } }, pacing)
  const refused = await execute('scenario register', { name: 'slow', recipe: copies }, fine.ws.root)
  expect(refused.error?.code).toBe('SCENARIO_INVALID')
  expect(refused.error?.message).toContain('slow plays its copies at real time')
})
