// A scenario run's turns when it draws: each drawn play takes the card for itself, so a long list or
// --repeat never keeps it from every other checkout's runs, and a headless play beside it plays
// without it. While a play waits for its turn its checkout lease is set down, so the checkout's
// commits and gate still run: each play after that is planned again on the tree as it is and plays
// a private project rebuilt on it, a drawn one that became timed takes the whole lease, and the run
// keeps its passes only when every play saw the same tree.

import { holderName, withTurn } from '../core/engine-admission.ts'
import type { Context } from '../core/operations.ts'
import { ensureImportCache } from '../engine/godot.ts'
import { checkoutTree } from '../verify/passes.ts'
import { runRender, type Plan, type ScenarioInput } from './plan.ts'
import type { IterationTurns, TurnPlan } from './play.ts'

/** Plans one scenario of the run again, by name, on the checkout's tree as it is now. */
export type Replan = (ctx: Context, name: string) => Plan

/** A play's plan on the tree as it is now, and that tree. */
interface Found {
  readonly tree: string | undefined
  readonly plan: Plan
}

/**
 * Each drawn play in a GPU turn of its own (a headless one plays at once), its checkout lease set
 * down while it waits, then its import cache refreshed. A play on a tree other than the one the run
 * planned on is planned again (`replan`), and marked moved when the tree differs from the one its
 * private project was built on, so playScenarios rebuilds it. A drawn play its new plan marks
 * timed, after a turn that took one slot, gives it back and takes the whole lease.
 * @param ctx - The operation's context.
 * @param input - The input.
 * @param replan - The replan.
 * @returns Each drawn play in a GPU turn of its own.
 */
export function eachInTurn(ctx: Context, input: ScenarioInput, replan: Replan): IterationTurns {
  const planned = checkoutTree(ctx.ws)
  let built = planned
  const trees = new Set<string | undefined>()
  const plans = new Map<string, Plan>()

  const find = (now: Context, plan: Plan): Found => {
    const tree = checkoutTree(now.ws)
    return { tree, plan: tree === planned ? plan : replan(now, plan.name) }
  }
  const playOn = <T>(
    now: Context,
    found: Found,
    play: (ctx: Context, turn: TurnPlan) => Promise<T>,
  ): Promise<T> => {
    const moved = found.tree !== built
    built = found.tree
    trees.add(found.tree)
    plans.set(found.plan.name, found.plan)
    return play(now, { plan: found.plan, moved })
  }
  const drawn = async <T>(
    plan: Plan,
    play: (ctx: Context, turn: TurnPlan) => Promise<T>,
  ): Promise<T> => {
    let timed = plan.recipe.timed === true
    for (;;) {
      const asked = timed
      const turn = {
        operation: holderName(ctx, 'scenario run'),
        render: 'gpu',
        timed: asked,
      } as const
      // oxlint-disable-next-line eslint/no-await-in-loop -- scenario runs take their turns one at a time
      const played = await withTurn(ctx, turn, async (now) => {
        await ensureImportCache(now)
        const found = find(now, plan)
        // A frame timing taken beside another job's drawing would be wrong: admit it again timed,
        // taking the whole lease.
        if (found.plan.recipe.timed === true && !asked) return null
        return { value: await playOn(now, found, play) }
      })
      if (played !== null) return played.value
      timed = true
    }
  }

  return {
    turn: async (plan, play) => {
      if (runRender(input, plan) === 'gpu') return drawn(plan, play)
      const found = find(ctx, plan)
      // A recipe that changed to draw while an earlier play waited takes its turn after all.
      if (runRender(input, found.plan) === 'gpu') return drawn(plan, play)
      if (found.tree !== built) await ensureImportCache(ctx)
      return playOn(ctx, found, play)
    },
    playedOn: () => {
      const [tree] = trees
      const steady = trees.size === 1 && tree === checkoutTree(ctx.ws)
      return { tree: steady ? tree : undefined, plans }
    },
  }
}
