import { expect, it } from 'vitest'

import type { Plan, ScenarioInput } from '../../src/scenario/plan.ts'
import { scenarioReuse } from '../../src/scenario/reuse.ts'
import { checkoutTree } from '../../src/verify/passes.ts'
import { useFixtures } from '../support/fixtures.ts'
import { inProcess } from '../support/in-process.ts'
import { passCheckout } from '../support/pass-fixture.ts'
import { plansOf } from '../support/shapes.ts'

const fixture = useFixtures()

const recipe = { script: 'tests/a.gd', args: [], alone: true, early: 0, late: null, lateWait: 1 }
const plan = (name: string, script = recipe.script): Plan => ({
  name,
  recipe: { ...recipe, script, covers: [] },
  args: [],
  timeout: 120,
})
const run: ScenarioInput = {
  names: ['a'],
  forward: [],
  repeat: 1,
  port: 0,
  plan: false,
  wait: 0,
  godotArgs: [],
  fresh: false,
  overwrite: false,
}

it('a scenario passed on this tree with the same options is reused; stress runs and drafts never', () => {
  const { f, ctx, id } = passCheckout(fixture)
  const plans = [plan('a'), plan('draft', '.tmp/draft.gd')]
  expect(scenarioReuse(ctx, run, plans).play).toHaveLength(2)
  scenarioReuse(ctx, run, plans).keep(
    ['a', 'draft'].map((name) => ({ name, iteration: 1, ok: true, copies: [] })),
  )
  const again = scenarioReuse(ctx, run, plans)
  expect(again.play.map((p) => p.name)).toEqual(['draft'])
  expect(again.reused.get('a')?.reused).toBe(id)
  expect(scenarioReuse(ctx, { ...run, repeat: 5 }, plans).play).toHaveLength(2)
  const shooting = plans.map((p) => ({ ...p, shots: '.tmp/shots' }))
  expect(scenarioReuse(ctx, { ...run, out: '.tmp/shots' }, shooting).play).toHaveLength(2)
  expect(scenarioReuse(ctx, run, [{ ...plan('a'), args: ['--dev'] }]).play).toHaveLength(1)
  expect(scenarioReuse(ctx, run, [{ ...plan('a'), seed: 2 }]).play).toHaveLength(1)
  expect(scenarioReuse(ctx, { ...run, fresh: true }, plans).play).toHaveLength(2)
  f.write('tests/a.gd', 'extends Node\n')
  expect(scenarioReuse(ctx, run, plans).play).toHaveLength(2)
})

it('scenario run returns the earlier passes of the scenarios it would play, starting no Godot', async () => {
  const { f, ctx, env, id } = passCheckout(fixture)
  const scenarios = { manifest: 'tests/scenarios/recipes.json', runner: 'tests/scenarios/drive.gd' }
  f.write('godot-cli.json', JSON.stringify({ version: 1, devShell: 'none', scenarios }))
  f.write('project.godot', '[application]\n')
  f.write('tests/scenarios/drive.gd', 'extends SceneTree\n')
  f.write('tests/a.gd', 'extends Node\n')
  f.write('tests/scenarios/recipes.json', JSON.stringify({ solo: recipe }))
  const planned = await inProcess(f.ws.root, 'scenario run', { names: ['solo'], plan: true }, env)
  scenarioReuse(ctx, { ...run, names: ['solo'] }, plansOf(planned.data)).keep([
    { name: 'solo', iteration: 1, ok: true, copies: [] },
  ])
  // The stand-in engine plays nothing: only a reused pass can pass.
  const result = await inProcess(f.ws.root, 'scenario run', { names: ['solo'] }, env)
  expect(result.data).toMatchObject({
    runs: [{ name: 'solo', iteration: 1, ok: true, copies: [], reused: id }],
  })
})

it('a run that gave the checkout lease back between its plays keeps its passes on the one tree they played, and none on two', () => {
  const { f, ctx } = passCheckout(fixture)
  const plans = [plan('a')]
  const passed = [{ name: 'a', iteration: 1, ok: true, copies: [] }]
  const queued = scenarioReuse(ctx, run, plans)
  f.write('tests/b.gd', 'extends Node\n')
  const tree = checkoutTree(ctx.ws)
  queued.keep(passed, { tree: undefined, plans: new Map() })
  expect(scenarioReuse(ctx, run, plans).play).toHaveLength(1)
  // Keyed before the wait, kept on the tree it played after it.
  queued.keep(passed, { tree, plans: new Map([['a', plan('a')]]) })
  expect(scenarioReuse(ctx, run, plans).play).toHaveLength(0)
})

it('a run whose plan, made again on the tree it played, takes shots keeps no pass; one not made again keeps its own', () => {
  const { ctx } = passCheckout(fixture)
  const plans = [plan('a')]
  const passed = [{ name: 'a', iteration: 1, ok: true, copies: [] }]
  const tree = checkoutTree(ctx.ws)
  const shooting = { ...plan('a'), recipe: { ...plan('a').recipe, shots: true } }
  scenarioReuse(ctx, run, plans).keep(passed, { tree, plans: new Map([['a', shooting]]) })
  expect(scenarioReuse(ctx, run, plans).play).toHaveLength(1)
  scenarioReuse(ctx, run, plans).keep(passed, { tree, plans: new Map() })
  expect(scenarioReuse(ctx, run, plans).play).toHaveLength(0)
})

it('a checkout outside git has no tree to key a pass on, so it keeps and reuses none', () => {
  const { ctx } = passCheckout(fixture)
  const outside = { ...ctx, ws: { ...ctx.ws, gitRoot: null } }
  const passed = [{ name: 'a', iteration: 1, ok: true, copies: [] }]
  scenarioReuse(outside, run, [plan('a')]).keep(passed)
  expect(scenarioReuse(ctx, run, [plan('a')]).play).toHaveLength(1)
})
