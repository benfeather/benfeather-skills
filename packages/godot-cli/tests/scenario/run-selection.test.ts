// scenario run --since picks by the change alone: an earlier pass changes what it plays, never what
// it picks, and the result names each pick's reason and each pass it reused (#300).
import { git } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'
import { z } from 'zod'

import { execute } from '../../src/core/operations.ts'
import { jobRequest } from '../../src/jobs/start.ts'
import { loadOperations } from '../../src/registry.ts'
import { scenarioReuse } from '../../src/scenario/reuse.ts'
import { scenariosToPlay } from '../../src/scenario/run-selection.ts'
import { changedPair, sinceInput } from '../support/changed-pair.ts'
import { defined, inNamespace, useFixtures } from '../support/fixtures.ts'
import { inProcess } from '../support/in-process.ts'
import { plansOf } from '../support/shapes.ts'

await loadOperations()

const setup = useFixtures()

inNamespace(
  'an earlier pass of one pick leaves --since picking the same checks for the same reasons, and the failure names the pass it reused',
  async () => {
    const { f, base, env, ctx, id } = changedPair(setup)
    const first = await inProcess(f.ws.root, 'scenario run', { since: base }, env)
    expect(first.error?.code).toBe('SCENARIOS_FAILED')
    const plans = await inProcess(f.ws.root, 'scenario run', { since: base, plan: true }, env)
    scenarioReuse(ctx, sinceInput(base), plansOf(plans.data)).keep([
      { name: 'a', iteration: 1, ok: true, copies: [] },
    ])
    const second = await inProcess(f.ws.root, 'scenario run', { since: base }, env)
    expect(second.error?.code).toBe('SCENARIOS_FAILED')
    const { selected: picked } = z
      .looseObject({ selected: z.looseObject({ why: z.looseObject({}) }) })
      .parse(defined(first.error).details)
    expect(Object.keys(picked.why)).toEqual(['a', 'b'])
    expect(second.error?.details).toMatchObject({ selected: picked, reused: { a: id } })
    expect(first.error?.details).not.toHaveProperty('reused')
    expect(second.error?.message).toMatch(/\ba\b.*\(job [^)]+\)/u)
  },
)

it('scenario run --since, started as a job, plays the checks scenario affected names', async () => {
  const { f, base } = changedPair(setup)
  const affected = await execute('scenario affected', { since: base }, f.ws.root)
  const job = jobRequest('scenario run', {}, ['--since', base, '--plan'])
  const plans = await execute(job.operation, job.input, f.ws.root)
  const names = z
    .array(z.looseObject({ name: z.string() }))
    .parse(plans.data)
    .map((plan) => plan.name)
    .join(' ')
  expect(names).not.toBe('')
  expect(names).toBe(z.looseObject({ names: z.string() }).parse(affected.data).names)
  // A change that affects no check plays nothing, and stands as nothing ran, saying why.
  const none = await execute('scenario run', { since: 'HEAD' }, f.ws.root)
  const line = expect.stringMatching(/^nothing ran: no check scenario to play, /u) as unknown
  expect(none).toMatchObject({ ok: true, data: { runs: [], verdict: { line } } })
  // It still says what it selected: no pick, so no reason.
  expect(none.data).toMatchObject({ selected: { line: expect.any(String) as unknown } })
  expect(
    z.looseObject({ selected: z.looseObject({ why: z.looseObject({}) }) }).parse(none.data).selected
      .why,
  ).toEqual({})
})

it('a run refused after selecting keeps its code and says what it selected', async () => {
  const { f, base } = changedPair(setup, false)
  const refused = await execute('scenario run', { since: base, alone: true }, f.ws.root)
  expect(refused.error?.code).toBe('SCENARIO_NEEDS_COPIES')
  const { selected } = z
    .looseObject({ selected: z.looseObject({ why: z.looseObject({}) }) })
    .parse(defined(refused.error).details)
  expect(Object.keys(selected.why)).toEqual(['a', 'b'])
})

it("a manifest edit's selection line says the checks were picked, not that they load it", () => {
  const { f, ctx, recipes } = changedPair(setup)
  const base = git(f.ws.root, ['rev-parse', 'HEAD'])
  const manifest = 'tests/scenarios/recipes.json'
  f.write(manifest, JSON.stringify({ ...recipes, a: { ...recipes.a, args: ['--seed', '2'] } }))
  git(f.ws.root, ['-c', 'core.hooksPath=/dev/null', 'commit', '-qam', 'Edit a'])
  const toPlay = scenariosToPlay(ctx, sinceInput(base))
  expect(toPlay.selected?.why).toEqual({ a: ['manifest'] })
  expect(toPlay.selected?.line).not.toMatch(/\bload/u)
})

it('scenario affected and scenario run --since list the same picks in manifest order, whatever order the changed paths pick them in (#323)', async () => {
  const solo = { args: [], alone: true, early: 0, late: null, lateWait: 1 }
  // The manifest names b before a, while the changed paths, game/a.gd then game/b.gd, pick a first.
  const recipes = {
    b: { ...solo, script: 'tests/scenarios/b.gd', covers: ['game/b.gd'] },
    a: { ...solo, script: 'tests/scenarios/a.gd', covers: ['game/a.gd'] },
  }
  const f = setup({
    'project.godot': '[application]\n',
    'game/a.gd': 'extends Node\n',
    'game/b.gd': 'extends Node\n',
    'tests/scenarios/drive.gd': 'extends SceneTree\n',
    'tests/scenarios/a.gd': 'extends Node\n',
    'tests/scenarios/b.gd': 'extends Node\n',
    'tests/scenarios/recipes.json': JSON.stringify(recipes),
  })
  const base = git(f.ws.root, ['rev-parse', 'HEAD'])
  f.write('game/a.gd', 'extends Node\n\nvar a := 1\n')
  f.write('game/b.gd', 'extends Node\n\nvar b := 1\n')
  git(f.ws.root, ['-c', 'core.hooksPath=/dev/null', 'commit', '-qam', 'Change both'])
  const affected = await execute('scenario affected', { since: base }, f.ws.root)
  const plans = await execute('scenario run', { since: base, plan: true }, f.ws.root)
  const picks = z
    .looseObject({ scenarios: z.array(z.looseObject({ name: z.string() })) })
    .parse(affected.data).scenarios
  expect(picks.map((pick) => pick.name)).toEqual(['b', 'a'])
  expect(z.looseObject({ names: z.string() }).parse(affected.data).names).toBe('b a')
  expect(
    z
      .array(z.looseObject({ name: z.string() }))
      .parse(plans.data)
      .map((plan) => plan.name),
  ).toEqual(['b', 'a'])
})

it('a run given no names and no change has nothing to play, and says how to give it some', async () => {
  const f = setup({ 'project.godot': '[application]\n', 'tests/scenarios/recipes.json': '{}' })
  const bare = await execute('scenario run', { plan: true }, f.ws.root)
  expect(bare.error?.code).toBe('INVALID_ARGUMENT')
  expect(bare.error?.message).toMatch(/name a scenario or suite, or give --changed or --since/u)
})
