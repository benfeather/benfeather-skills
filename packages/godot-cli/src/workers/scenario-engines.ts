// The engines a scenario run admits, one a copy: what each claims of the machine's engine memory
// by the way it draws, and the slots a copy drawn in software takes.

import type { Engine } from '@benfeather-skills/engine-runtime'

import { type ClaimBasis, engineClaims, refuseOversizeClaim } from '../core/engine-limits.ts'
import { present } from '../core/narrow.ts'
import { copyRender, type ScenarioWork } from '../scenario/copies.ts'
import { copyRoles } from '../scenario/plan.ts'

/**
 * How many slots of a copy drawn in software takes: llvmpipe spreads each frame over several cores,
 * so two such copies counted as one slot each starve under other checkouts' load.
 */
const softwareCopySlots = 2

/**
 * What each copy of a run claims of the machine's engine memory, by the way it draws (a client of a
 * headlessClients run headless, its host as the run draws): the scenario's recent peak drawn that
 * way, else what a headless or drawn copy may hold.
 * @param work - The work.
 * @returns What each copy of a run claims of the machine's engine memory, by the way it draws.
 */
export function scenarioClaims(
  work: Readonly<
    Pick<ScenarioWork, 'render' | 'headlessClients' | 'peaksGB'> & {
      recipe: Readonly<Pick<ScenarioWork['recipe'], 'alone' | 'early'>>
    }
  >,
): readonly ClaimBasis[] {
  return copyRoles(work.recipe).map((role) => {
    const render = copyRender(work, role)
    const peakGB = work.peaksGB?.[render]
    if (peakGB !== undefined) return { peakGB }
    return render === 'headless' ? 'headless' : 'drawn'
  })
}

/**
 * The engines of a run, one a copy, as admission declares them: each held to the per-process limit
 * (its recipe's memoryGB, when it says) and claiming its recent peak drawn its way, else that way's
 * default; a copy drawn in software takes softwareCopySlots engine slots.
 * @param ws - The checkout.
 * @param work - The work.
 * @returns The engines of a run, one a copy, as admission declares them.
 */
export function scenarioEngines(
  ws: Parameters<typeof engineClaims>[0],
  work: Parameters<typeof scenarioClaims>[0] & Readonly<{ recipe: ScenarioWork['recipe'] }>,
): Engine[] {
  const roles = copyRoles(work.recipe)
  const engines = engineClaims(ws, roles.length, {
    recipe: work.recipe,
    claim: scenarioClaims(work),
  })
  return engines.map((engine, index) =>
    copyRender(work, present(roles[index], `copy ${index + 1}'s role`)) === 'software'
      ? Object.assign(engine, { slots: softwareCopySlots })
      : engine,
  )
}

/**
 * A run's engines (scenarioEngines), refused up front when its copies together claim more than the
 * machine's whole engine memory budget.
 *
 * @param ws - The checkout.
 * @param work - The work.
 * @returns A run's engines.
 * @throws ToolError MEMORY_OVER_BUDGET, naming the recipe's fields that fit it.
 */
export function admissibleEngines(
  ws: Parameters<typeof engineClaims>[0],
  work: Parameters<typeof scenarioEngines>[1],
): Engine[] {
  const engines = scenarioEngines(ws, work)
  refuseOversizeClaim(engines, { headlessClients: work.headlessClients === true })
  return engines
}
