// How fast a scenario's game time passes against the wall clock, under the profile's
// scenarios.pacing. A scenario played alone steps its copy with Godot's --fixed-fps: each frame plays
// 1/fps s of game time however long it takes, so a headless copy plays many times faster than real
// time, and a drawn one, whose frames cost the card tens of milliseconds, at a low step plays fewer
// of them for the same game time. Copies over a network can't be stepped, as each would run at its
// own pace: those the pipeline plays (checks and shot recipes) take the game's speed option, so
// every copy plays K times faster in step with the others, or say they need real time.

import type { Render } from '../engine/visuals.ts'
import type { RecipeView, RecipeViews } from './recipes.ts'

/** The profile's scenarios.pacing, as a run reads it. */
export interface Pacing {
  readonly drawnFps: number
  readonly headlessFps: number
  readonly speedFlag?: string | undefined
}

/**
 * The --fixed-fps a run's copies step at, or none for real time: the recipe's own fixedFps, else
 * for a recipe played alone, neither timed nor real time, the profile's step for how it draws. The
 * run's own --fixed-fps among its engine options wins over both.
 * @param pacing - The pacing.
 * @param recipe - The recipe.
 * @param render - The render.
 * @param godotArgs - The godot args.
 * @returns The.
 */
export function stepFps(
  pacing: Pacing | undefined,
  recipe: RecipeView,
  render: Render,
  godotArgs: readonly string[],
): number | undefined {
  if (godotArgs.includes('--fixed-fps')) return undefined
  if (recipe.fixedFps !== undefined) return recipe.fixedFps
  if (pacing === undefined || !recipe.alone || recipe.timed === true || recipe.realTime === true)
    return undefined
  return render === 'headless' ? pacing.headlessFps : pacing.drawnFps
}

/**
 * The K the last `flag K` in `args` gives, or NaN when it gives none or no number.
 * @param args - The arguments.
 * @param flag - The flag.
 * @returns The K the last `flag K` in `args` gives, or NaN when it gives none or no number.
 */
function speedOf(args: readonly string[], flag: string): number {
  const at = args.lastIndexOf(flag)
  const value = at === -1 ? undefined : args[at + 1]
  return value === undefined ? Number.NaN : Number(value)
}

/**
 * Each recipe the pipeline plays (not a sweep) whose copies would play at real time with nothing
 * saying they must: one with copies, neither timed nor real time, whose args lack the profile's
 * speed flag. None when the profile names no speed flag.
 * @param recipes - The recipes.
 * @param pacing - The pacing.
 * @returns Each recipe the pipeline plays.
 */
export function unpaced(recipes: RecipeViews, pacing: Pacing | undefined): string[] {
  const flag = pacing?.speedFlag
  if (flag === undefined || flag === '') return []
  return Object.entries(recipes)
    .filter(
      ([, recipe]) =>
        recipe.sweep !== true &&
        !recipe.alone &&
        recipe.timed !== true &&
        recipe.realTime !== true &&
        !(speedOf(recipe.args, flag) > 1),
    )
    .map(
      ([name]) =>
        `${name} plays its copies at real time: give it ${flag} K in its args, K above 1, so the game plays K times faster (8 suits most), or mark it realTime: true and say why in its driver`,
    )
}
