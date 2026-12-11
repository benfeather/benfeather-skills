// A headless play of a drawn run plays at once, planned again and rebuilt when the tree moved.
import { expect, it } from 'vitest'

import type { Plan, ScenarioInput } from '../../src/scenario/plan.ts'
import { eachInTurn } from '../../src/scenario/turns.ts'
import { checkoutTree } from '../../src/verify/passes.ts'
import { useFixtures } from '../support/fixtures.ts'
import { passCheckout } from '../support/pass-fixture.ts'

const fixture = useFixtures()

const recipe = { script: 'tests/a.gd', args: [], alone: true, early: 0, late: null, lateWait: 1 }
const plan = (name: string): Plan => ({
  name,
  recipe: { ...recipe, covers: [] },
  args: [],
  timeout: 120,
})
const headless: ScenarioInput = {
  names: ['a'],
  forward: [],
  repeat: 1,
  port: 0,
  plan: false,
  wait: 0,
  godotArgs: [],
  fresh: false,
  overwrite: false,
  render: 'headless',
}

it('a headless play on a tree that moved since the run planned is planned again, marked moved, and the run played on no one tree', async () => {
  const { f, ctx } = passCheckout(fixture)
  const replanned: string[] = []
  const turns = eachInTurn(ctx, headless, (_now, name) => {
    replanned.push(name)
    return plan(name)
  })
  expect(await turns.turn(plan('a'), (_now, turn) => Promise.resolve(turn.moved))).toBe(false)
  expect(turns.playedOn().tree).toBe(checkoutTree(ctx.ws))
  f.write('tests/b.gd', 'extends Node\n')
  expect(await turns.turn(plan('a'), (_now, turn) => Promise.resolve(turn.moved))).toBe(true)
  expect(replanned).toEqual(['a'])
  expect(turns.playedOn().tree).toBeUndefined()
})
