// What one play of a scenario needs of the machine: the turn it asks for, and whether the turn it
// got is enough once the tree has been read again.

import type { Engine } from '@benfeather-skills/engine-runtime'

import { holderName, type Turn } from '../core/engine-admission.ts'
import { engineClaims } from '../core/engine-limits.ts'
import type { Context } from '../core/operations.ts'
import { importCacheDrift } from '../import/state.ts'
import { admissibleEngines } from '../workers/scenario-engines.ts'
import { runRender, type Plan, type ScenarioInput } from './plan.ts'
import type { TurnPlan } from './play.ts'
import { recentPeaks } from './play-times.ts'

/** A play's turn, which always takes engines. */
export type PlayTurn = Turn & Readonly<{ engines: readonly Engine[] }>

/** A play as the tree has it: its plan, its copies' recent peaks, and the turn it needs. */
export type Needs = Readonly<{ plan: Plan; peaksGB: TurnPlan['peaksGB']; turn: PlayTurn }>

/**
 * What `engines` take together.
 * @param engines - The engines.
 * @returns Their slots and memory claim.
 */
const totals = (engines: readonly Engine[]) => ({
  slots: engines.reduce((sum, { slots }) => sum + (slots ?? 1), 0),
  claimBytes: engines.reduce((sum, { memory }) => sum + memory.claimBytes, 0),
})

/**
 * Whether what `asked` took is enough for a play that needs `needed`.
 * @param asked - The turn taken.
 * @param needed - The turn the play needs.
 * @returns Whether the play fits in it.
 */
export function covers(asked: PlayTurn, needed: PlayTurn): boolean {
  const has = totals(asked.engines)
  const wants = totals(needed.engines)
  return (
    (needed.render !== 'gpu' || asked.render === 'gpu') &&
    (needed.timed !== true || asked.timed === true) &&
    has.slots >= wants.slots &&
    has.claimBytes >= wants.claimBytes
  )
}

/**
 * What a play of `plan` needs: the card when it draws there (all of it when timed), and an engine a
 * copy.
 *
 * @param ctx - The operation's context.
 * @param input - The input.
 * @param plan - The plan.
 * @returns What the play needs.
 * @throws ToolError MEMORY_OVER_BUDGET for copies that together claim more than the whole budget.
 */
export function needsOf(ctx: Context, input: ScenarioInput, plan: Plan): Needs {
  const render = runRender(input, plan)
  const { recipe } = plan
  const peaksGB = recentPeaks(ctx.ws, plan.name)
  const engines = admissibleEngines(ctx.ws, {
    recipe,
    render,
    peaksGB,
    ...(recipe.headlessClients === true ? { headlessClients: true as const } : {}),
  })
  return {
    plan,
    peaksGB,
    turn: {
      operation: holderName(ctx, 'scenario run'),
      render,
      timed: render === 'gpu' && recipe.timed === true,
      engines,
    },
  }
}

/**
 * `turn`, claiming what an import does when the play has one to run first that its copies' claim
 * would not hold: inside that claim the import could not queue for the rest.
 * @param ctx - The operation's context.
 * @param turn - The turn the play needs.
 * @returns The turn the play and its import need.
 */
export function withImport(ctx: Context, turn: PlayTurn): PlayTurn {
  const importer = engineClaims(ctx.ws)
  const { slots, claimBytes } = totals(turn.engines)
  if (claimBytes >= totals(importer).claimBytes) return turn
  const { classes, assets } = importCacheDrift(ctx.ws, ctx.snapshot?.vouched)
  if (classes.length === 0 && assets.length === 0) return turn
  return { ...turn, engines: importer.map((engine) => Object.assign(engine, { slots })) }
}
