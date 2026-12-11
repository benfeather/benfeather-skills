// Which scenarios a set of changed paths affects: by declared coverage, by what each run loads,
// and by the manifest entries a change edits. Pure but for reading the checkout's files.

import { isDeepStrictEqual } from 'node:util'

import { readJson, type Workspace } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { loadable } from '../change/place.ts'
import { config } from '../core/config.ts'
import { localPath } from '../core/context.ts'
import { present } from '../core/narrow.ts'
import { reached, referenceGraph, sourceOf } from '../game-tests/reference-graph.ts'
import { checksOf, sweepsOf, type RecipeView, type RecipeViews } from './recipes.ts'

/**
 * Whether a recipe's script or declared coverage includes a path.
 * @param recipe - The recipe.
 * @param path - The path.
 * @returns Whether a recipe's script or declared coverage includes a path.
 */
const covers = (recipe: RecipeView, path: string) =>
  [recipe.script, ...recipe.covers].some(
    (prefix) => path === prefix || path.startsWith(prefix.replace(/\/$/u, '') + '/'),
  )

/**
 * How a changed file picked a check: its script or declared coverage holds the file (`covers`), its
 * run loads a file no check covers (`loads`), it is in the smoke suite (`smoke`) or a check at all
 * (`all`) for a file every check loads, its manifest entry changed (`manifest`), or the change
 * reaches everything (`everything`).
 */
export type PickedBy = 'covers' | 'loads' | 'smoke' | 'all' | 'manifest' | 'everything'

/** A check the change picked: the changed files that picked it, and how they did. */
export type PickedCheck = {
  readonly name: string
  readonly files: readonly string[]
  readonly why: readonly PickedBy[]
}

/**
 * The selected checks with their files and how they were picked, the files every or no check loads,
 * and the sweeps whose coverage includes a file.
 */
export interface Affected {
  readonly scenarios: readonly PickedCheck[]
  readonly everyScenario: readonly string[]
  /** The checks added for files loaded by every scenario. Omitted when there are no such files. */
  readonly everyScenarioFallback?: 'smoke' | 'all'
  readonly noScenario: readonly string[]
  readonly sweeps: readonly { readonly name: string; readonly files: readonly string[] }[]
}

/** One check a changed file picks, and how. */
type Hit = { readonly name: string; readonly by: PickedBy }

const hitsBy = (names: readonly string[], by: PickedBy): Hit[] =>
  names.map((name) => ({ name, by }))

/**
 * Each check the paths pick, in the order `checks` names them (the manifest's, as scenario run
 * --since plays them), with the paths that picked it and how, each once in the order they came.
 * @param checks - The checks.
 * @param paths - The paths.
 * @param matches - The matches.
 * @returns Each check the paths pick, in the order `checks` names them.
 */
function picked(
  checks: readonly string[],
  paths: readonly string[],
  matches: (path: string) => readonly Hit[],
): PickedCheck[] {
  const picks = new Map<string, { files: Set<string>; why: Set<PickedBy> }>()
  for (const path of paths)
    for (const { name, by } of matches(path)) {
      const pick = picks.get(name) ?? { files: new Set<string>(), why: new Set<PickedBy>() }
      pick.files.add(path)
      pick.why.add(by)
      picks.set(name, pick)
    }
  return checks.flatMap((name) => {
    const pick = picks.get(name)
    return pick === undefined ? [] : [{ name, files: [...pick.files], why: [...pick.why] }]
  })
}

/**
 * Each name with the paths `matches` gives it, in the order the paths came.
 * @param paths - The paths.
 * @param matches - The matches.
 * @returns Each name with the paths `matches` gives it, in the order the paths came.
 */
export function byName(
  paths: readonly string[],
  matches: (path: string) => readonly string[],
): { name: string; files: string[] }[] {
  const hits = new Map<string, string[]>()
  for (const path of paths)
    for (const name of matches(path)) hits.set(name, [...(hits.get(name) ?? []), path])
  return [...hits].map(([name, files]) => ({ name, files }))
}

/**
 * The recipes' names whose script or covers include the path.
 * @param recipes - The recipes.
 * @param path - The path.
 * @returns The recipes' names whose script or covers include the path.
 */
export const covering = (recipes: RecipeViews, path: string): string[] =>
  Object.entries(recipes)
    .filter(([, recipe]) => covers(recipe, path))
    .map(([name]) => name)

/** The profile rules for selecting checks beyond what a run loads. */
export interface Apart {
  /** Whether the path is a unit test: test --changed runs it, and no scenario loads it. */
  readonly unitTest: (path: string) => boolean
  /** The scenario manifest's path, which the runner reads and no game file loads. */
  readonly manifest?: string | undefined
  /** The recipes whose entries in the manifest at `path` the change added or changed. */
  readonly edited: (path: string) => readonly string[]
  /** The suite to add for files every check loads. */
  readonly smoke?: readonly string[] | undefined
}

/** A file's text before the change; none where the change added it. */
export type BeforeText = (path: string) => string | undefined

/**
 * The names of the manifest's entries that differ from, or are missing in, its text before.
 * @param ws - The checkout.
 * @param before - The state before.
 * @param manifest - The manifest.
 * @returns The names of the manifest's entries that differ from, or are missing in, its text
 *   before.
 */
function editedRecipes(ws: Workspace, before: BeforeText, manifest: string): string[] {
  const now = readJson<Record<string, unknown>>(localPath(ws, manifest, true))
  const text = before(manifest)
  // New since the change began: every entry is.
  const was = text === undefined ? {} : z.record(z.string(), z.unknown()).parse(JSON.parse(text))
  return Object.keys(now).filter((name) => !isDeepStrictEqual(now[name], was[name]))
}

/**
 * The selection rules for this checkout: its GUT tests, its smoke suite and its scenario manifest,
 * whose entries changed since the text `before` gives are the recipes it affects.
 * @param ws - The checkout.
 * @param before - The state before.
 * @returns The selection rules for this checkout.
 */
export function apartIn(ws: Workspace, before: BeforeText): Apart {
  const { tests, scenarios } = config(ws)
  const manifest = scenarios?.manifest
  let edited: readonly string[] | undefined
  return {
    unitTest: (path) => path.startsWith(`${tests.directory}/`) && path.endsWith(tests.suffix),
    manifest,
    edited: (path) => (edited ??= editedRecipes(ws, before, path)),
    smoke: scenarios?.suites['smoke'],
  }
}

/**
 * The recipes affected by a unit test or the manifest. Other paths use coverage and loads.
 * @param group - The group.
 * @param path - The path.
 * @param apart - The apart.
 * @returns The recipes affected by a unit test or the manifest.
 */
function apartFromLoads(group: RecipeViews, path: string, apart: Apart): string[] | undefined {
  if (apart.unitTest(path)) return []
  if (path === apart.manifest) return apart.edited(path).filter((name) => name in group)
  return undefined
}

/** Each scenario's name with the files it loads: what Godot can load of its run's reach. */
export type Loads = ReadonlyMap<string, ReadonlySet<string>>

/**
 * The scenarios that load a file, or `every` when they all do and there are several.
 * @param path - The path.
 * @param loads - The loads.
 * @returns The scenarios that load a file, or `every` when they all do and there are several.
 */
function loaders(path: string, loads: Loads): string[] | 'every' {
  const names = [...loads].filter(([, files]) => files.has(sourceOf(path))).map(([name]) => name)
  return loads.size > 1 && names.length === loads.size ? 'every' : names
}

/**
 * Select checks by declared coverage or by loads when no check covers the path. For a file every
 * check loads, add the smoke suite (or all checks) to its declared matches. Each pick says how it
 * was picked (PickedBy). Sweeps are listed separately by coverage.
 * @param paths - The paths.
 * @param recipes - The recipes.
 * @param loading - The loading.
 * @param apart - The apart.
 * @returns The affected.
 */
export function affectedScenarios(
  paths: readonly string[],
  recipes: RecipeViews,
  loading: (checks: RecipeViews) => Loads,
  apart: Apart,
): Affected {
  const checks = checksOf(recipes)
  const sweeps = sweepsOf(recipes)
  const smoke = apart.smoke?.filter((name) => Object.hasOwn(checks, name)) ?? []
  const fallback = smoke.length > 0 ? 'smoke' : 'all'
  const fallbackHits = hitsBy(fallback === 'smoke' ? smoke : Object.keys(checks), fallback)
  const everyScenario: string[] = []
  const noScenario: string[] = []
  let loads: Loads | undefined
  const hitsOf = (path: string): Hit[] => {
    const loaded = loaders(path, (loads ??= loading(checks)))
    const covered = hitsBy(covering(checks, path), 'covers')
    if (loaded === 'every') {
      everyScenario.push(path)
      return [...fallbackHits, ...covered]
    }
    return covered.length > 0 ? covered : hitsBy(loaded, 'loads')
  }
  const scenarios = picked(Object.keys(checks), paths, (path) => {
    const edited = apartFromLoads(checks, path, apart)
    const hits = edited === undefined ? hitsOf(path) : hitsBy(edited, 'manifest')
    if (hits.length === 0) noScenario.push(path)
    return hits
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
 * the runner and the driver, and all they load, less what Godot can't load; with `before`, also
 * what a run from those roots loaded before the change of the files it deleted (readBefore).
 * @param ws - The checkout.
 * @param recipes - The recipes.
 * @param before - The state before.
 * @returns What each scenario's run loads, from the reference graph `test --changed` reads.
 */
export function scenarioLoads(
  ws: Workspace,
  recipes: RecipeViews,
  before: (roots: readonly string[]) => Iterable<string> = () => [],
): Loads {
  const graph = referenceGraph(ws)
  const runner = config(ws).scenarios?.runner
  const memo = new Map<string, boolean>()
  return new Map(
    Object.entries(recipes).map(([name, recipe]) => {
      // A profile with recipes names their runner.
      const roots = ['project.godot', present(runner, 'the scenario runner'), recipe.script]
      const now = [...reached(graph, roots)].filter((path) => loadable(ws, path, memo))
      return [name, new Set([...now, ...before(roots)])]
    }),
  )
}
