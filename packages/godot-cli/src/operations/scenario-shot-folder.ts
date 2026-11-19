import type { RecipeView } from './scenario-recipes.ts'

/** Where a shot scenario's shots go when the run names no folder: one per scenario and run. */
const shotRoot = '.tmp/scenarios'

/**
 * The folder a run passes the game as --out: the run's own --out, else, for a recipe that takes
 * shots and a run that saves them nowhere else (no --out after --, no --video),
 * .tmp/scenarios/NAME/STAMP/, stamped with when the run started so each run keeps its shots.
 *
 * @param input - The run's --out, options after -- and --video.
 * @param recipe - The scenario's recipe, which says whether it takes shots.
 * @param target - The scenario's name and when the run started.
 * @returns The folder, or undefined when the run passes no --out of its own.
 */
export function shotFolder(
  input: {
    readonly out?: string | undefined
    readonly forward: readonly string[]
    readonly video?: string | undefined
  },
  recipe: Pick<RecipeView, 'shots'>,
  target: ScenarioTarget,
): string | undefined {
  if (input.out !== undefined) return input.out
  if (recipe.shots !== true || input.forward.includes('--out') || input.video !== undefined)
    return undefined
  const stamp = new Date(target.started).toISOString().replaceAll(/[:.]/gu, '-')
  return `${shotRoot}/${target.name}/${stamp}`
}

/** A scenario to plan: its name, and when the run that plays it started. */
export interface ScenarioTarget {
  readonly name: string
  /** Milliseconds since the epoch. */
  readonly started: number
}
