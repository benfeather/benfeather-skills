import type { RecipeView } from './recipes.ts'

/** Which of the profile's budgets holds a run: a check's, or a shot recipe's. */
export type Budget = 'check' | 'shots'

/**
 * How long a run's copies have: the run's --timeout, else the recipe's timeout or 480 s, held to
 * the shot budget for a recipe that takes shots and the check budget for a check. A sweep, a
 * recording (--video) and a check drawn for --out are held to neither. budget names the one that
 * stops it.
 * @param input - The input.
 * @param recipe - The recipe.
 * @param shots - The shots.
 * @param budgets - The budgets.
 * @returns How long a run's copies have.
 */
export function runLimit(
  input: { readonly timeout?: number | undefined; readonly video?: string | undefined },
  recipe: RecipeView,
  shots: string | undefined,
  budgets: Readonly<{ checkBudget: number; shotBudget: number }>,
): { timeout: number; budget?: Budget } {
  if (input.timeout !== undefined) return { timeout: input.timeout }
  const timeout = recipe.timeout ?? 480
  if (recipe.sweep === true || input.video !== undefined) return { timeout }
  const budget = recipe.shots === true ? 'shots' : shots === undefined ? 'check' : undefined
  if (budget === undefined) return { timeout }
  const seconds = budget === 'shots' ? budgets.shotBudget : budgets.checkBudget
  return timeout < seconds ? { timeout } : { timeout: seconds, budget }
}
