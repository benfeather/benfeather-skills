import { existsSync, mkdirSync, symlinkSync } from 'node:fs'
import { basename, join, relative, sep } from 'node:path'

import { ToolError } from '@benfeather-skills/engine-runtime'

import { localPath } from '../core/context.ts'
import type { Context } from '../core/operations.ts'
import { pinnedTree } from '../core/pinned-sources.ts'
import { leftOut } from '../engine/pinned-project.ts'
import type { Plan } from './plan.ts'
import { scopeShotFolder } from './shot-folder.ts'

// The private project links every top-level entry but dot-folders, so a draft in .tmp/ is
// missing from it: link such a driver into a reserved folder and point the copies there. A run on
// pinned sources (merge's) plays the tree's driver alone: one the tree lacks is refused, never
// linked from the checkout, where git may ignore it, nor taken from an entry the project fills from
// elsewhere (.godot/, the checkout's import cache). The driver's path is judged as the checkout
// resolves it (./, a parent step, an absolute path), never as spelt, and one outside it is refused.
function visibleDriver(
  ctx: Pick<Context, 'ws' | 'env'>,
  project: string,
  plan: Plan,
  index: number,
): Plan {
  const pinned = pinnedTree(ctx.env) !== undefined
  const path = relative(ctx.ws.root, localPath(ctx.ws, plan.recipe.script)).split(sep).join('/')
  const fromTree = !pinned || !leftOut(path.replace(/\/.*/su, ''))
  if (fromTree && existsSync(join(project, path)))
    return { ...plan, recipe: { ...plan.recipe, script: path } }
  if (pinned)
    throw new ToolError(
      'DRIVER_NOT_COMMITTED',
      `${plan.name}'s driver ${plan.recipe.script} isn't in the commit merge checks: commit it (or point the recipe at a committed one), then run merge check, or land.sh, again.`,
      { scenario: plan.name, script: plan.recipe.script },
    )
  const script = `godot_cli_drafts/${index}_${basename(plan.recipe.script)}`
  mkdirSync(join(project, 'godot_cli_drafts'), { recursive: true })
  // Each repeat plays the same draft: its link is made once.
  if (!existsSync(join(project, script)))
    symlinkSync(join(ctx.ws.root, path), join(project, script))
  return { ...plan, recipe: { ...plan.recipe, script } }
}

/**
 * The plan as one repeat plays it in the private project at `project`: its driver visible there
 * (visibleDriver), its shots in the repeat's own folder (scopeShotFolder).
 * @param ctx - The operation's context.
 * @param project - The project.
 * @param plan - The plan.
 * @param at - Where it is.
 * @returns The plan as one repeat plays it in the private project at `project`.
 */
export function sitedPlan(
  ctx: Pick<Context, 'ws' | 'env'>,
  project: string,
  plan: Plan,
  at: Readonly<{ index: number; stem: string | undefined; repeat: number }>,
): Plan {
  return scopeShotFolder(visibleDriver(ctx, project, plan, at.index), at.stem, at.repeat)
}
