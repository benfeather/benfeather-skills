import { isDeepStrictEqual } from 'node:util'

import { changedFiles, git, readJson, ToolError, type Workspace } from 'dev-runtime'
import { z } from 'zod'

import { config } from '../core/config.ts'
import { firstParty, localPath } from '../core/context.ts'
import { define } from '../core/operations.ts'
import { loadable, reached, referenceGraph, sourceOf } from './reference-graph.ts'
import { scenarioRecipes, type RecipeView, type RecipeViews } from './scenario-recipes.ts'

/**
 * Where HEAD left `ref`: their merge base, so a branch moved on since, such as master, adds none of
 * its own commits' files; a bad ref fails.
 */
function baseOf(ws: Workspace, ref: string): string {
  try {
    git(ws.root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])
  } catch {
    throw new ToolError('INVALID_ARGUMENT', `${ref} names no commit.`)
  }
  try {
    return git(ws.root, ['merge-base', ref, 'HEAD'])
  } catch {
    // Unrelated histories: diff from ref itself.
    return ref
  }
}

/** Whether a recipe's script or declared coverage includes a path. */
const covers = (recipe: RecipeView, path: string) =>
  [recipe.script, ...recipe.covers].some(
    (prefix) => path === prefix || path.startsWith(prefix.replace(/\/$/u, '') + '/'),
  )

/**
 * What a change maps to: each check scenario with its files, the files every or no check loads, and
 * apart each sweep whose covers include a file.
 */
export interface Affected {
  scenarios: { name: string; files: string[] }[]
  everyScenario: string[]
  noScenario: string[]
  sweeps: { name: string; files: string[] }[]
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

/** What the profile sets apart from what a run loads. */
export interface Apart {
  /** Whether the path is a unit test: test --changed runs it, and no scenario loads it. */
  readonly unitTest: (path: string) => boolean
  /** The scenario manifest's path, which the runner reads and no game file loads. */
  readonly manifest?: string | undefined
  /** The recipes whose manifest entries the change added or changed; asked for the manifest only. */
  readonly edited: () => readonly string[]
}

/** The names of the manifest's entries that differ from, or are missing in, its text at `base`. */
function editedRecipes(ws: Workspace, base: string, manifest: string): string[] {
  const now = readJson<Record<string, unknown>>(localPath(ws, manifest, true))
  let before: Record<string, unknown> = {}
  try {
    before = JSON.parse(git(ws.root, ['show', `${base}:${manifest}`])) as Record<string, unknown>
  } catch {
    // New since the base, or no history: every entry is.
  }
  return Object.keys(now).filter((name) => !isDeepStrictEqual(now[name], before[name]))
}

/**
 * What the profile sets apart in the checkout: its GUT tests, by their folder and suffix, and its
 * scenario manifest, whose entries changed since `base` (a commit) are the recipes it affects.
 */
export function apartIn(ws: Workspace, base: string): Apart {
  const { tests, scenarios } = config(ws)
  const manifest = scenarios?.manifest
  let edited: readonly string[] | undefined
  return {
    unitTest: (path) => path.startsWith(`${tests.directory}/`) && path.endsWith(tests.suffix),
    manifest,
    edited: () => (edited ??= manifest === undefined ? [] : editedRecipes(ws, base, manifest)),
  }
}

/**
 * The recipes in `group` a path is declared to affect, or undefined when it declares none, for what
 * loads it to settle: none for a unit test, those whose entries changed for the manifest, else
 * those whose covers include it.
 */
function declared(group: RecipeViews, path: string, apart: Apart): string[] | undefined {
  if (apart.unitTest(path)) return []
  if (path === apart.manifest) return apart.edited().filter((name) => name in group)
  const covered = covering(group, path)
  return covered.length > 0 ? covered : undefined
}

/** Each scenario's name with the files it loads: what Godot can load of its run's reach. */
export type Loads = ReadonlyMap<string, ReadonlySet<string>>

/**
 * The scenarios that load each file, or `every` when they all do and there are several, for a file
 * no declared coverage includes.
 */
function loaders(path: string, loads: Loads): string[] | 'every' {
  const names = [...loads].filter(([, files]) => files.has(sourceOf(path))).map(([name]) => name)
  return loads.size > 1 && names.length === loads.size ? 'every' : names
}

/**
 * The check scenarios whose declared coverage includes each path or, for a path none covers, those
 * whose run loads it (`loading` is called once, with the checks, only then); a path every check
 * loads, or none, is listed apart, as is a unit test, which no run loads. A sweep is never named:
 * those whose covers include a path are listed apart, under sweeps.
 */
export function affectedScenarios(
  paths: readonly string[],
  recipes: RecipeViews,
  loading: (checks: RecipeViews) => Loads,
  apart: Apart,
): Affected {
  const checks = Object.fromEntries(Object.entries(recipes).filter(([, r]) => r.sweep !== true))
  const sweeps = Object.fromEntries(Object.entries(recipes).filter(([, r]) => r.sweep === true))
  const everyScenario: string[] = []
  const noScenario: string[] = []
  let loads: Loads | undefined
  const scenarios = byName(paths, (path) => {
    const names = declared(checks, path, apart) ?? loaders(path, (loads ??= loading(checks)))
    if (names === 'every') everyScenario.push(path)
    else if (names.length === 0) noScenario.push(path)
    return names === 'every' ? [] : names
  })
  return {
    scenarios,
    everyScenario,
    noScenario,
    sweeps: byName(paths, (path) => declared(sweeps, path, apart) ?? []),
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

const everyNote =
  'Every check scenario loads the files in everyScenario, as each plays the game, so names leaves them out: run the checks that exercise them, or a suite by its name.'

define({
  name: 'scenario affected',
  description:
    "Suggest the check scenarios a change can break: for each given or changed file, the checks whose declared coverage includes it or, for a file none covers, those whose run loads it (the autoloads, the runner and the driver, and what they load, by the dependency graph test --changed uses, where a res:// folder a script names, as a scan's root, reaches every file under it, and a bare res:// the whole project: give a scan the narrowest root). A file every check loads goes in everyScenario rather than naming them all (a note says what to run), and one no check can load (a doc, a tool's script, a file in a .gdignore'd folder, a GUT test, which test --changed runs) in noScenario. A change to the scenario manifest names the checks whose entries it added or changed (against HEAD, or the merge base with --since) and lists such sweeps apart, or goes in noScenario when it changed none. A sweep (a recipe marked sweep: a tuning sweep, shot set or performance measurement, judged by a human) is never named, as merge never plays one: sweeps lists apart each whose covers include a file, to play by name only when the change is what it shoots or measures. Use it to pick what to run after a change (--changed), or after commits (--since master, or HEAD~1). Its names field holds the checks' names on one line, to pass to scenario run.",
  schema: z
    .object({
      files: z
        .array(z.string())
        .default([])
        .describe(
          'The changed files, as paths in the checkout. Default: none, unless --changed or --since.',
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
    const { selectFiles } = await import('./checks.ts')
    if (
      [input.files.length > 0, input.changed, input.since !== undefined].filter(Boolean).length > 1
    )
      throw new ToolError('INVALID_ARGUMENT', 'Give files, --changed or --since, not two of them.')
    const since = input.since === undefined || input.since === '' ? undefined : input.since
    const base = since === undefined ? 'HEAD' : baseOf(ctx.ws, since)
    const paths =
      since === undefined
        ? selectFiles(ctx.ws, input)
        : changedFiles(ctx.ws, base).filter((path) => firstParty(path))
    const recipes = scenarioRecipes(ctx)
    const affected = affectedScenarios(
      paths,
      recipes,
      (checks) => scenarioLoads(ctx.ws, checks),
      apartIn(ctx.ws, base),
    )
    return {
      // The scenarios' names on one line, to give scenario run (or job start) as they are.
      names: affected.scenarios.map((scenario) => scenario.name).join(' '),
      ...affected,
      ...(affected.everyScenario.length > 0 ? { note: everyNote } : {}),
    }
  },
})
