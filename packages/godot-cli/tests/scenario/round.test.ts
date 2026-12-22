// What a round counts when a play beside others was stopped by a limit on its wall time.
import { expect, it } from 'vitest'

import type { Context } from '../../src/core/operations.ts'
import type { PlayedIteration, ScenarioRun } from '../../src/scenario/iteration.ts'
import type { Plan, ScenarioInput } from '../../src/scenario/plan.ts'
import type { IterationTurns } from '../../src/scenario/play.ts'
import { playRound } from '../../src/scenario/round.ts'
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
const plan = (name: string): Plan => ({
  name,
  recipe: { ...recipe, covers: [] },
  args: [],
  timeout: 30,
  unregistered: true,
})
const host = { role: 'host', ok: false, checks: 1 }
const failed = { iteration: 1, ok: false, timeout: 30, seconds: 30 }

/** How a play beside others can end that its company may have caused, and one it can't have. */
const endings = {
  budget: { run: { ...failed, budget: 'check', copies: [{ ...host, timedOut: true }] } },
  host: { run: { ...failed, error: 'HOST_NOT_READY' }, overdue: true },
  assertion: { run: { ...failed, copies: [{ ...host, failures: 1 }] } },
} as const satisfies Record<string, Readonly<{ run: Omit<ScenarioRun, 'name'>; overdue?: boolean }>>

/**
 * Plays a round of `slow` and `other`, side by side when `beside`, whose `slow` ends as `ending`
 * says on its first play and passes any other.
 * @param ending - How it ends.
 * @param beside - Whether they play side by side.
 * @returns The run it counts, and how many times it played.
 */
async function round(ending: keyof typeof endings, beside: boolean) {
  const { ctx } = passCheckout(fixture)
  let plays = 0
  const found = (each: Plan) => ({ plan: each, peaksGB: {}, moved: false, importCache: null })
  const turns: IterationTurns = {
    turn: (each, play) => play(ctx, found(each)),
    join: (each, play) => Promise.resolve(beside ? { played: play(ctx, found(each)) } : undefined),
  }
  const playIn =
    () =>
    async (_ctx: Context, now: { plan: Plan }): Promise<PlayedIteration> => {
      // Let the round start the play's sibling before it ends.
      await new Promise((resolve) => {
        setTimeout(resolve, 20)
      })
      const { name } = now.plan
      if (name === 'slow') plays += 1
      const end =
        name === 'slow' && plays === 1 ? endings[ending] : { run: { iteration: 1, ok: true } }
      const base = { work: work('', {}), granted: 'headless' as const, overdue: false }
      return { ...base, ...end, run: { ...end.run, name } }
    }
  const stop = () => {}
  const runs = await playRound(ctx, input, {
    plans: [plan('slow'), plan('other')],
    turns,
    playIn,
    stop,
  })
  removeWork()
  return { run: runs[0], plays }
}

it.each(['budget', 'host'] as const)(
  'a play its %s limit stopped beside a sibling is played again alone, and that one counts',
  async (ending) => {
    const { run, plays } = await round(ending, true)
    expect(plays).toBe(2)
    expect(run?.ok).toBe(true)
    expect(run?.note).toContain('played again alone')
  },
)

it('a play a limit stopped alone, or a check failed beside a sibling, keeps its verdict', async () => {
  expect(await round('budget', false)).toMatchObject({ plays: 1, run: { ok: false } })
  expect(await round('assertion', true)).toMatchObject({ plays: 1, run: { ok: false } })
})
