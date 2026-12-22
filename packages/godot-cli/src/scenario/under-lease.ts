// The turns of a run that keeps its checkout lease throughout, as verify's does: verify judges the
// one tree its other steps read, so nothing is planned again, and the project is built once.

import { admit } from '@benfeather-skills/engine-runtime'

import { insideOf } from '../core/engine-admission.ts'
import type { Context } from '../core/operations.ts'
import { ensureImportCache } from '../engine/godot.ts'
import { joining } from './join.ts'
import type { ScenarioInput } from './plan.ts'
import { needsOf } from './play-needs.ts'
import type { IterationTurns } from './play.ts'

/**
 * Each play queueing for its engines under the run's lease, the first once the import cache is
 * refreshed.
 * @param ctx - The operation's context.
 * @param input - The input.
 * @returns The turns.
 */
export function underLease(ctx: Context, input: ScenarioInput): IterationTurns {
  const joins = joining(ctx, input)
  let imported: ReturnType<typeof ensureImportCache> | undefined
  return {
    turn: async (plan, play) => {
      const importCache = await (imported ??= ensureImportCache(ctx))
      const { peaksGB, turn } = needsOf(ctx, input, plan)
      return admit(ctx.ws, { ...turn, inside: insideOf(ctx) }, (admission) => {
        joins.began(plan)
        const now = { ...ctx, env: admission.env, admission }
        return play(now, { plan, peaksGB, moved: false, importCache })
      })
    },
    join: (plan, play) => {
      return joins.join(() => needsOf(ctx, input, plan), play)
    },
  }
}
