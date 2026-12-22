// One round of a scenario run: each of its scenarios played once, side by side as far as the
// engines free allow, and played again alone when their company may be why it failed.

import type { Render } from '@benfeather-skills/engine-runtime'

import { present } from '../core/narrow.ts'
import type { Context } from '../core/operations.ts'
import { finishIteration, type PlayedIteration, type ScenarioRun } from './iteration.ts'
import { limitFailure } from './limit-failure.ts'
import type { Plan, ScenarioInput } from './plan.ts'
import { playBeside } from './play-beside.ts'
import { recordPlayTime } from './play-times.ts'
import type { IterationTurns, PlayIn } from './play.ts'

/** Added to a run that counts its second play. */
const againNote =
  "A limit on its wall time stopped it beside the run's other scenarios, so it was played again alone, which this is."

/**
 * `run`, its play time and memory recorded in the history when its scenario is registered
 * (play-times.ts), under the render it was admitted to draw in (`granted`): a recipe changed while
 * the play waited for its turn plays, and is recorded, as its turn found it.
 * @param ctx - The operation's context.
 * @param plan - The plan.
 * @param granted - The granted.
 * @param run - The run.
 * @returns The scenario run.
 */
async function recorded(
  ctx: Context,
  plan: Plan,
  granted: Render,
  run: ScenarioRun,
): Promise<ScenarioRun> {
  if (plan.unregistered !== true && run.seconds !== undefined)
    await recordPlayTime(ctx.ws, {
      name: plan.name,
      render: granted,
      seconds: run.seconds,
      ...run.memory,
      ok: run.ok,
      at: new Date().toISOString(),
    })
  return run
}

/**
 * Whether a limit on its wall time stopped the play (its budget or timeout, a software stall, its
 * host's start), which siblings slowing it can bring on.
 * @param played - The play.
 * @returns Whether one did.
 */
const ranOutOfTime = (played: PlayedIteration): boolean =>
  !played.run.ok && (played.overdue || limitFailure(played.run) !== undefined)

/** A round's plays: their plans, the turns they take, what plays each, and what stops them all. */
export interface RoundPlays {
  readonly plans: readonly Plan[]
  readonly turns: IterationTurns
  readonly playIn: (index: number) => PlayIn<PlayedIteration>
  readonly stop: () => void
}

/**
 * Plays each scenario once, side by side (playBeside). A play that a limit on its wall time stopped
 * while others played is played again alone once they have ended, and that one counts.
 * @param ctx - The operation's context.
 * @param input - The input.
 * @param plays - The round's plays.
 * @returns Their runs, in the plans' order.
 */
export async function playRound(
  ctx: Context,
  input: ScenarioInput,
  plays: RoundPlays,
): Promise<ScenarioRun[]> {
  const { plans, turns, playIn, stop } = plays
  const round = await playBeside([...plans.entries()], {
    turn: ([index, plan], begun) =>
      turns.turn(plan, (now, found) => {
        begun()
        return playIn(index)(now, found)
      }),
    join: ([index, plan]) => turns.join(plan, playIn(index)),
    stop,
  })
  const runs: ScenarioRun[] = []
  for (const [index, plan] of plans.entries()) {
    const { value: first, beside } = present(round[index], `${plan.name}'s play`)
    const again = beside && ranOutOfTime(first)
    // oxlint-disable-next-line eslint/no-await-in-loop -- each plays alone
    const played = again ? await turns.turn(plan, playIn(index)) : first
    // A recording is encoded after the play's turn, so the GPU goes to the next run meanwhile.
    // oxlint-disable-next-line eslint/no-await-in-loop -- a run that records plays one scenario
    const run = await finishIteration(ctx, input, played)
    const noted = again ? { ...run, note: [run.note, againNote].filter(Boolean).join(' ') } : run
    // oxlint-disable-next-line eslint/no-await-in-loop -- each append takes the history's lock
    runs.push(await recorded(ctx, plan, played.granted, noted))
  }
  return runs
}
