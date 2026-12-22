// The turns of a run that keeps its checkout lease, and what a run does when one of them fails.
import { expect, it } from 'vitest'

import type { ScenarioRun } from '../../src/scenario/iteration.ts'
import type { Plan, ScenarioInput } from '../../src/scenario/plan.ts'
import { playScenarios, type IterationTurns } from '../../src/scenario/play.ts'
import { underLease } from '../../src/scenario/under-lease.ts'
import { useFixtures } from '../support/fixtures.ts'
import { passCheckout } from '../support/pass-fixture.ts'
import { removeWork, work } from '../support/scenario-work.ts'

const fixture = useFixtures()

const input: ScenarioInput = {
  names: [],
  forward: [],
  repeat: 1,
  port: 0,
  plan: false,
  wait: 0,
  godotArgs: [],
  fresh: false,
  overwrite: false,
}
const recipe = { script: 'a.gd', args: [], alone: true, early: 0, late: null, lateWait: 1 }
const plan = (name: string, timed = false): Plan => ({
  name,
  recipe: { ...recipe, covers: [], timed },
  args: [],
  timeout: 30,
})

it('a play under the kept lease lets others join it as planned, but one that times frames does not', async () => {
  const { ctx } = passCheckout(fixture)
  const turns = underLease(ctx, input)
  const joinedBeside = (first: Plan) =>
    turns.turn(first, async () => {
      const joined = await turns.join(plan('b'), (_now, found) => Promise.resolve(found))
      return joined?.played
    })
  expect(await joinedBeside(plan('a'))).toMatchObject({ plan: { name: 'b' }, moved: false })
  expect(await joinedBeside(plan('a', true))).toBeUndefined()
})

it('a run one of whose scenarios can not be played fails with why, and keeps no pass', async () => {
  const { ctx } = passCheckout(fixture)
  const kept: (readonly ScenarioRun[])[] = []
  const turns: IterationTurns = {
    turn: () => Promise.reject(new Error('no engine')),
    join: () => Promise.resolve(undefined),
  }
  const plans = [plan('a'), plan('b')]
  const reuse = {
    reused: new Map<string, ScenarioRun>(),
    play: plans,
    keep: (runs: readonly ScenarioRun[]) => {
      kept.push(runs)
    },
  }
  const { network } = work('', {})
  removeWork()
  const playing = playScenarios(ctx, input, { plans, reuse, network, stems: new Map() }, turns)
  await expect(playing).rejects.toThrow('no engine')
  expect(kept).toEqual([])
})
