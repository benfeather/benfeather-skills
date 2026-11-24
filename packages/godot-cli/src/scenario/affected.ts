import { isDeepStrictEqual } from 'node:util'

import { changeSet, readJson, ToolError, type Workspace } from 'dev-runtime'
import { z } from 'zod'

import { changeSourceOf, refuseNamedWith } from '../change/flags.ts'
import { reachOf, type Reach } from '../change/reach.ts'
import { nothingReason } from '../change/select.ts'
import { config } from '../core/config.ts'
import { localPath } from '../core/context.ts'
import { define, type Context } from '../core/operations.ts'
import { loadable, reached, referenceGraph, sourceOf } from '../game-tests/reference-graph.ts'
import { playCosts, recipeCost } from './play-times.ts'
import { scenarioRecipes, type RecipeView, type RecipeViews } from './recipes.ts'

/** Whether a recipe's script or declared coverage includes a path. */
const covers = (recipe: RecipeView, path: string) =>
  [recipe.script, ...recipe.covers].some(
    (prefix) => path === prefix || path.startsWith(prefix.replace(/\/$/u, '') + '/'),
  )

/**
 * The selected checks with their files, the files every or no check loads, and the sweeps whose
 * coverage includes a file.
 */
export interface Affected {
  readonly scenarios: readonly { readonly name: string; readonly files: readonly string[] }[]
  readonly everyScenario: readonly string[]
  /** The checks added for files loaded by every scenario. Omitted when there are no such files. */
  readonly everyScenarioFallback?: 'smoke' | 'all'
  readonly noScenario: readonly string[]
  readonly sweeps: readonly { readonly name: string; readonly files: readonly string[] }[]
}

/** Each name with the paths `matches` gives it, in the order the paths came. */
function byName(paths: readonly string[], matches: (path: string) => readonly string[]) {
  const hits = new Map<string, string[]>()
  for (const path of paths)
    for (const name of matches(path)) hits.set(name, [...(hits.get(name) ?? []), path])
  return [...hits].map(([name, files]) => ({ name, files }))
}

/** The recipes' names whose script or covers include the path. */
const covering = (recipes: RecipeViews, path: string) =>
  Object.entries(recipes)
    .filter(([, recipe]) => covers(recipe, path))
    .map(([name]) => name)

/** The profile rules for selecting checks beyond what a run loads. */
export interface Apart {
  /** Whether the path is a unit test: test --changed runs it, and no scenario loads it. */
  readonly unitTest: (path: string) => boolean
  /** The scenario manifest's path, which the runner reads and no game file loads. */
  readonly manifest?: string | undefined
  /** The recipes whose manifest entries the change added or changed; asked for the manifest only. */
  readonly edited: () => readonly string[]
  /** The suite to add for files every check loads. */
  readonly smoke?: readonly string[] | undefined
}

/** A file's text before the change; none where the change added it. */
export type BeforeText = (path: string) => string | undefined

/** The names of the manifest's entries that differ from, or are missing in, its text before. */
function editedRecipes(ws: Workspace, before: BeforeText, manifest: string): string[] {
  const now = readJson<Record<string, unknown>>(localPath(ws, manifest, true))
  const text = before(manifest)
  // New since the change began: every entry is.
  const was = text === undefined ? {} : (JSON.parse(text) as Record<string, unknown>)
  return Object.keys(now).filter((name) => !isDeepStrictEqual(now[name], was[name]))
}

/**
 * The selection rules for this checkout: its GUT tests, its smoke suite and its scenario manifest,
 * whose entries changed since the text `before` gives are the recipes it affects.
 */
export function apartIn(ws: Workspace, before: BeforeText): Apart {
  const { tests, scenarios } = config(ws)
  const manifest = scenarios?.manifest
  let edited: readonly string[] | undefined
  return {
    unitTest: (path) => path.startsWith(`${tests.directory}/`) && path.endsWith(tests.suffix),
    manifest,
    edited: () => (edited ??= manifest === undefined ? [] : editedRecipes(ws, before, manifest)),
    smoke: scenarios?.suites['smoke'],
  }
}

/** The recipes affected by a unit test or the manifest. Other paths use coverage and loads. */
function apartFromLoads(group: RecipeViews, path: string, apart: Apart): string[] | undefined {
  if (apart.unitTest(path)) return []
  if (path === apart.manifest) return apart.edited().filter((name) => name in group)
  return undefined
}

/** Each scenario's name with the files it loads: what Godot can load of its run's reach. */
export type Loads = ReadonlyMap<string, ReadonlySet<string>>

/** The scenarios that load a file, or `every` when they all do and there are several. */
function loaders(path: string, loads: Loads): string[] | 'every' {
  const names = [...loads].filter(([, files]) => files.has(sourceOf(path))).map(([name]) => name)
  return loads.size > 1 && names.length === loads.size ? 'every' : names
}

/**
 * Select checks by declared coverage or by loads when no check covers the path. For a file every
 * check loads, add the smoke suite (or all checks) to its declared matches. Sweeps are listed
 * separately by coverage.
 */
export function affectedScenarios(
  paths: readonly string[],
  recipes: RecipeViews,
  loading: (checks: RecipeViews) => Loads,
  apart: Apart,
): Affected {
  const checks = Object.fromEntries(Object.entries(recipes).filter(([, r]) => r.sweep !== true))
  const sweeps = Object.fromEntries(Object.entries(recipes).filter(([, r]) => r.sweep === true))
  const smoke = apart.smoke?.filter((name) => Object.hasOwn(checks, name)) ?? []
  const fallback = smoke.length > 0 ? 'smoke' : 'all'
  const fallbackNames = fallback === 'smoke' ? smoke : Object.keys(checks)
  const everyScenario: string[] = []
  const noScenario: string[] = []
  let loads: Loads | undefined
  const scenarios = byName(paths, (path) => {
    const selected = apartFromLoads(checks, path, apart)
    const loaded = selected ?? loaders(path, (loads ??= loading(checks)))
    if (loaded === 'every') {
      everyScenario.push(path)
      return [...new Set([...fallbackNames, ...covering(checks, path)])]
    }
    const covered = selected ?? covering(checks, path)
    const names = covered.length > 0 ? covered : loaded
    if (names.length === 0) noScenario.push(path)
    return names
  })
  return {
    scenarios,
    everyScenario,
    ...(everyScenario.length > 0 ? { everyScenarioFallback: fallback } : {}),
    noScenario,
    sweeps: byName(paths, (path) => apartFromLoads(sweeps, path, apart) ?? covering(sweeps, path)),
  }
}

/**
 * What each scenario's run loads, from the reference graph `test --changed` reads: the autoloads,
 * the runner and the driver, and all they load, less what Godot can't load.
 */
export function scenarioLoads(ws: Workspace, recipes: RecipeViews): Loads {
  const graph = referenceGraph(ws)
  const runner = config(ws).scenarios?.runner
  const memo = new Map<string, boolean>()
  const starts = ['project.godot', ...(runner === undefined ? [] : [runner])]
  return new Map(
    Object.entries(recipes).map(([name, recipe]) => [
      name,
      new Set(
        [...reached(graph, [...starts, recipe.script])].filter((path) => loadable(ws, path, memo)),
      ),
    ]),
  )
}

/** The first line of the result when shared files expand the selection. */
function everyNote(
  count: number,
  fallback: NonNullable<Affected['everyScenarioFallback']>,
): string {
  const shared = `${count} changed ${count === 1 ? 'file is' : 'files are'} loaded by every scenario.`
  const choice =
    fallback === 'smoke'
      ? 'Added the smoke suite alongside checks covering those files.'
      : 'With no smoke suite containing check scenarios, added all check scenarios.'
  return `${shared} ${choice}`
}

/**
 * What playing `names` costs by their recent plays: the seconds of those with a history, summed,
 * and the names that have none yet.
 */
function playEstimate(ctx: Context, recipes: RecipeViews, names: readonly string[]) {
  const costs = playCosts(ctx.ws)
  const known = new Map(
    names.flatMap((name) => {
      const recipe = recipes[name]
      const cost = recipe === undefined ? undefined : recipeCost(costs, name, recipe)
      return cost === undefined ? [] : [[name, cost.seconds] as const]
    }),
  )
  const unplayed = names.filter((name) => !known.has(name))
  return {
    playSeconds: [...known.values()].reduce((sum, seconds) => sum + seconds, 0),
    ...(unplayed.length > 0 ? { unplayed } : {}),
  }
}

/** The recipes that are sweeps, and those that are checks. */
const sweepsOf = (recipes: RecipeViews) =>
  Object.fromEntries(Object.entries(recipes).filter(([, recipe]) => recipe.sweep === true))

/**
 * What scenario affected says of a change's reach: the checks its loaded paths select, with the
 * paths Godot doesn't load in noScenario; every check for a reach of everything, and none for a
 * reach of nothing, with `reason` saying why.
 */
export function affectedByReach(
  ctx: Context,
  reach: Reach,
  recipes: RecipeViews,
): Affected & { readonly reason?: string } {
  const loading = (checks: RecipeViews) => scenarioLoads(ctx.ws, checks)
  const apart = apartIn(ctx.ws, (path) => reach.set.text(path, 'before'))
  if (reach.kind === 'paths') {
    const found = affectedScenarios(
      reach.loaded.map((change) => change.path),
      recipes,
      loading,
      apart,
    )
    return { ...found, noScenario: [...found.noScenario, ...reach.unloaded.map((c) => c.path)] }
  }
  const present = reach.set.paths.filter((c) => c.difference !== 'deleted').map((c) => c.path)
  const sweeps = byName(present, (path) => covering(sweepsOf(recipes), path))
  if (reach.kind === 'empty')
    return {
      scenarios: [],
      everyScenario: [],
      noScenario: reach.set.paths.map((change) => change.path),
      sweeps,
      reason: nothingReason(ctx, reach),
    }
  const checks = Object.keys(recipes).filter((name) => recipes[name]?.sweep !== true)
  return {
    scenarios: checks.map((name) => ({ name, files: [] })),
    everyScenario: [],
    noScenario: [],
    sweeps,
    reason: `every check scenario: ${reach.reason}`,
  }
}

/** What the given files, the checkout's change (--changed) or the change since a commit affect. */
async function changeAffects(
  ctx: Context,
  input: Readonly<{ files: readonly string[]; changed: boolean; since?: string | undefined }>,
  recipes: RecipeViews,
): Promise<Affected & { readonly reason?: string }> {
  const named = input.files.length > 0
  refuseNamedWith(named, input, 'files')
  const source = changeSourceOf(input)
  if (source !== undefined) return affectedByReach(ctx, reachOf(ctx.ws, changeSet(ctx.ws, source)), recipes)
  // selectFiles reads no selection as the whole project, which would name every check.
  if (!named)
    throw new ToolError(
      'INVALID_ARGUMENT',
      'scenario affected was given no change, and would read the whole project as changed: give the changed files, --changed (the uncommitted change) or --since REF (the change since a branch or commit).',
    )
  // Loaded late, as the checks register operations of their own.
  const { selectFiles } = await import('../checks/checks.ts')
  let head: ReturnType<typeof changeSet> | undefined
  return affectedScenarios(
    selectFiles(ctx.ws, input),
    recipes,
    (checks) => scenarioLoads(ctx.ws, checks),
    apartIn(ctx.ws, (path) => (head ??= changeSet(ctx.ws, { kind: 'uncommitted' })).text(path, 'before')),
  )
}

define({
  name: 'scenario affected',
  description:
    "Suggest the check scenarios a change can break: for each given or changed file, the checks whose declared coverage includes it or, for a file none covers, those whose run loads it (the autoloads, the runner and the driver, and what they load, by the dependency graph test --changed uses, where a res:// folder a script names, as a scan's root, reaches every file under it, and a bare res:// the whole project: give a scan the narrowest root). A file every check loads goes in everyScenario and selects the smoke suite plus the checks that cover it. With no smoke suite containing check scenarios, it selects all checks. The note and everyScenarioFallback say which happened. A file no check covers or loads goes in noScenario (a doc, a tool's script, a file in a .gdignore'd folder, a GUT test, which test --changed runs). A change to the scenario manifest names the checks whose entries it added or changed (against HEAD, or the merge base with --since) and lists such sweeps apart, or goes in noScenario when it changed none. A sweep (a recipe marked sweep: a tuning sweep, shot set or performance measurement, judged by a human) is listed separately under sweeps when its coverage includes a changed file. Use it to pick what to run after a change (--changed), or after commits (--since master, or HEAD~1); it needs files, --changed or --since, and refuses none. Its names field holds the checks' names on one line, to pass to scenario run; scenario run --since plays the same checks, and job start \"scenario run\" -- --since REF plays them in the background. playSeconds is what they cost to play, from each one's median over its recent plays in any checkout, drawn as its recipe draws (scenario list shows each), and unplayed names those with no play yet.",
  schema: z
    .object({
      files: z
        .array(z.string())
        .default([])
        .describe(
          'The changed files, as paths in the checkout. Give files, --changed or --since: with none of them it refuses, rather than read the whole project as changed.',
        ),
      changed: z
        .boolean()
        .default(false)
        .describe(
          'Use every file that differs from HEAD, staged or not, and every new one. Default false.',
        ),
      since: z
        .string()
        .optional()
        .describe(
          'A commit, branch or tag: use every file changed since HEAD left it (from their merge base, so commits on it since add nothing), committed, staged or not, and every new one. Give files, changed or since, not two.',
        ),
    })
    .strict(),
  positional: ['files'],
  handler: async (ctx, input) => {
    const recipes = scenarioRecipes(ctx)
    const { reason, ...affected } = await changeAffects(ctx, input, recipes)
    const fallback = affected.everyScenarioFallback
    const note =
      reason ?? (fallback === undefined ? undefined : everyNote(affected.everyScenario.length, fallback))
    return {
      ...(note === undefined ? {} : { note }),
      // The scenarios' names on one line, to give scenario run (or job start) as they are.
      names: affected.scenarios.map((scenario) => scenario.name).join(' '),
      ...playEstimate(
        ctx,
        recipes,
        affected.scenarios.map((scenario) => scenario.name),
      ),
      ...affected,
    }
  },
})
