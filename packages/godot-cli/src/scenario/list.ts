// scenario list: each registered recipe on one line, with how long it has been taking to play.
import { z } from 'zod'

import { define } from '../core/operations.ts'
import { costText, playCosts, recipeCost, type PlayCost } from './play-times.ts'
import { scenarioRecipes, type Recipe, type RecipeView } from './recipes.ts'
import { defaultShotFolder } from './shot-folder.ts'

/**
 * Who plays a recipe: the host alone or with a client (so whether --alone applies), and joiners.
 * @param recipe - The recipe.
 * @returns Who plays a recipe.
 */
function players(recipe: RecipeView): string[] {
  const late = recipe.late ?? ''
  return [
    recipe.alone ? 'alone: true' : 'host+client, alone: false',
    recipe.early ? `+${recipe.early} early` : '',
    late === '' ? '' : `late joiner on "${late}"`,
  ]
}

/**
 * How a recipe plays: where its shots go by default, its kind, how it draws, and its limits.
 * @param name - The name.
 * @param recipe - The recipe.
 * @returns How a recipe plays.
 */
function playing(name: string, recipe: RecipeView): string[] {
  return [
    recipe.shots === true
      ? `shots to ${defaultShotFolder(name, 'STAMP')} unless --out or --video`
      : '',
    recipe.sweep === true ? 'sweep' : '',
    recipe.timed === true ? 'timed' : '',
    recipe.realTime === true ? 'real time' : '',
    recipe.render === undefined ? '' : `render ${recipe.render}`,
    (recipe.timeout ?? 0) === 0 ? '' : `timeout ${recipe.timeout} s`,
    recipe.fixedFps === undefined ? '' : `stepped at ${recipe.fixedFps} fps`,
    recipe.memoryGB === undefined ? '' : `memory ${recipe.memoryGB} GB`,
  ]
}

/**
 * A recipe's line in scenario list: who plays, how it plays, its recent play time, and its game
 * options.
 * @param name - The name.
 * @param recipe - The recipe.
 * @param cost - The cost.
 * @returns A recipe's line in scenario list.
 */
export function recipeLine(name: string, recipe: RecipeView, cost?: PlayCost): string {
  const notes = [
    ...players(recipe),
    ...playing(name, recipe),
    cost === undefined ? '' : `plays ${costText(cost)}`,
  ].filter(Boolean)
  return `${name}  (${notes.join(', ')})  ${recipe.args.join(' ')}`.trimEnd()
}

define({
  name: 'scenario list',
  description:
    'List the registered scenario recipes: who plays (alone: true for the host by itself, or host and client with alone: false, which scenario run --alone refuses; early and late joiners), where a shots recipe saves its shots when the run gives neither --out nor --video, how long it plays and how much memory it takes (playTime: the median wall time of its last 20 plays in any checkout drawn as the recipe draws by default, with peakGB, the most one of its processes held resident over them, beside limitGB, the per-process limit the latest ran under: a peak near its limit wants memoryGB raised in the recipe before it fails MEMORY_LIMIT), and their game options. Use it to find a scenario to run, check how one is set up, or find the slow ones.',
  schema: z.object({}).strict(),
  handler: (ctx): Record<string, Recipe & { playTime?: PlayCost }> => {
    const costs = playCosts(ctx.ws)
    return Object.fromEntries(
      Object.entries(scenarioRecipes(ctx)).map(([name, recipe]) => {
        const cost = recipeCost(costs, name, recipe)
        return [name, cost === undefined ? recipe : { ...recipe, playTime: cost }]
      }),
    )
  },
  text: (data) =>
    Object.entries(data)
      .map(([name, { playTime, ...recipe }]) => recipeLine(name, recipe, playTime))
      .join('\n'),
})
