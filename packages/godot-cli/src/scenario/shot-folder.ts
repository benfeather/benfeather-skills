import { basename, join } from 'node:path'

import type { Workspace } from 'dev-runtime'

import { writablePath } from '../core/context.ts'
import type { Plan, ScenarioInput } from './plan.ts'
import type { RecipeView } from './recipes.ts'

/**
 * Where a shot scenario's shots go when the run names no folder: one per scenario and run.
 *
 * @param name - The scenario's name.
 * @param stamp - When the run started, as a folder name (scenario list shows STAMP).
 * @returns The folder, relative to the checkout.
 */
export function defaultShotFolder(name: string, stamp: string): string {
  return `.tmp/scenarios/${name}/${stamp}`
}

/**
 * The folder a run passes the game as --out: the run's own --out, else, for a recipe that takes
 * shots and a run that saves them nowhere else (no --out after --, no --video) and wants them (no
 * --no-shots), .tmp/scenarios/NAME/STAMP/, stamped with when the run started so each run keeps its
 * shots.
 *
 * @param input - The run's --out, options after --, --video and --no-shots.
 * @param recipe - The scenario's recipe, which says whether it takes shots.
 * @param target - The scenario's name and when the run started.
 * @returns The folder, or undefined when the run passes no --out of its own.
 */
export function shotFolder(
  input: {
    readonly out?: string | undefined
    readonly forward: readonly string[]
    readonly video?: string | undefined
    readonly noShots?: boolean | undefined
  },
  recipe: Pick<RecipeView, 'shots'>,
  target: ScenarioTarget,
): string | undefined {
  if (input.out !== undefined) return input.out
  const elsewhere = input.forward.includes('--out') || input.video !== undefined
  if (recipe.shots !== true || input.noShots === true || elsewhere) return undefined
  const stamp = new Date(target.started).toISOString().replaceAll(/[:.]/gu, '-')
  return defaultShotFolder(target.name, stamp)
}

/** A scenario to plan: its name, and when the run that plays it started. */
export interface ScenarioTarget {
  readonly name: string
  /** Milliseconds since the epoch. */
  readonly started: number
}

/**
 * The names to use under an explicit --out for a batch, based on the job's scenario log names.
 * Distinguish names whose basenames sanitize to the same string, including paths to draft drivers.
 *
 * @param input - The requested shot output and repeat count.
 * @param names - The distinct scenario names after suite expansion.
 * @returns Folder stems keyed by scenario name, empty when no scoping is needed.
 */
export function shotFolderStems(
  input: Pick<ScenarioInput, 'out' | 'forward' | 'repeat'>,
  names: readonly string[],
): ReadonlyMap<string, string> {
  const stems = new Map<string, string>()
  if (names.length * input.repeat <= 1) return stems
  if (input.out === undefined && !input.forward.includes('--out')) return stems
  const used = new Set<string>()
  for (const name of names) {
    const stem = basename(name).replaceAll(/[^\w-]/gu, '_')
    let unique = stem
    for (let ordinal = 2; used.has(unique); ordinal++) unique = `${stem}_${ordinal}`
    used.add(unique)
    stems.set(name, unique)
  }
  return stems
}

/**
 * Put the caller's --out paths under this run's subfolder and report the effective one.
 *
 * @param ws - The checkout whose writable paths are allowed.
 * @param plan - The plan with the original output paths.
 * @param stem - The scenario's unique folder stem, if the batch scopes its shots.
 * @param iteration - The zero-based repeat index.
 * @returns The plan with the paths used by this run.
 */
export function scopeShotFolder(
  ws: Workspace,
  plan: Plan,
  stem: string | undefined,
  iteration: number,
): Plan {
  if (stem === undefined || plan.shots === undefined) return plan
  const directory = `${stem}_${iteration + 1}`
  const args = plan.args.map((arg, i) =>
    i > plan.recipe.args.length && plan.args[i - 1] === '--out'
      ? writablePath(ws, join(arg, directory))
      : arg,
  )
  const shots = args[args.lastIndexOf('--out') + 1]
  return shots === undefined ? plan : { ...plan, args, shots }
}
