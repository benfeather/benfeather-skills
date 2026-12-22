// A scenario run's turns: each play takes what it holds of the machine for itself, the card when it
// draws and an engine a copy, so a long list or --repeat never keeps them from every other
// checkout's runs. While a play queues for any of it the checkout lease is set down, so the
// checkout's commits and gate still run, and everything the play reads of the tree (its recipe, the
// import cache, the private project's files) is read after the wait, holding the lease again: a
// play that then needs more than its turn took gives the turn back and asks for that, and the run
// keeps its passes only when every play saw the same tree.

import { withTurn } from '../core/engine-admission.ts'
import type { Context } from '../core/operations.ts'
import { ensureImportCache } from '../engine/godot.ts'
import { checkoutTree } from '../verify/passes.ts'
import type { Plan, ScenarioInput } from './plan.ts'
import type { IterationTurns, TurnPlan } from './play.ts'
import { covers, needsOf, withImport, type Needs } from './play-needs.ts'

/** Plans one scenario of the run again, by name, on the checkout's tree as it is now. */
export type Replan = (ctx: Context, name: string) => Plan

/**
 * Each play in a turn of its own (withTurn), then its import cache refreshed. A play on a tree
 * other than the one the run planned on (or on one git can't tell apart) is planned again
 * (`replan`), and marked moved when the tree differs from the one its private project was built on,
 * so playScenarios rebuilds it. A play whose new plan needs more than its turn took (a recipe that
 * became timed or drawn, or takes more copies) gives it back and takes that.
 * @param ctx - The operation's context.
 * @param input - The input.
 * @param replan - The replan.
 * @returns Each play in a turn of its own.
 */
export function eachInTurn(ctx: Context, input: ScenarioInput, replan: Replan): IterationTurns {
  const planned = checkoutTree(ctx.ws)
  let built = planned
  const trees = new Set<string | undefined>()
  const plans = new Map<string, Plan>()

  const playOn = async <T>(
    now: Context,
    { plan, peaksGB }: Needs,
    found: string | undefined,
    play: (ctx: Context, turn: TurnPlan) => Promise<T>,
  ): Promise<T> => {
    const importCache = await ensureImportCache(now)
    // An import may write .import and .uid files of its own.
    const tree = importCache === null ? found : checkoutTree(now.ws)
    const moved = tree === undefined || tree !== built
    built = tree
    trees.add(tree)
    plans.set(plan.name, plan)
    return play(now, { plan, peaksGB, moved, importCache })
  }

  return {
    turn: async (plan, play) => {
      let next = needsOf(ctx, input, plans.get(plan.name) ?? plan).turn
      for (;;) {
        const asked = next
        // oxlint-disable-next-line eslint/no-await-in-loop -- a play takes its turns one at a time
        const played = await withTurn(ctx, asked, async (now) => {
          const tree = checkoutTree(now.ws)
          const isPlanned = tree !== undefined && tree === planned
          const needs = needsOf(now, input, isPlanned ? plan : replan(now, plan.name))
          const needed = withImport(now, needs.turn)
          if (!covers(asked, needed)) return { needed }
          return { value: await playOn(now, needs, tree, play) }
        })
        if ('value' in played) return played.value
        next = played.needed
      }
    },
    playedOn: () => {
      const [tree] = trees
      const steady = trees.size === 1 && tree === checkoutTree(ctx.ws)
      return { tree: steady ? tree : undefined, plans }
    },
  }
}
