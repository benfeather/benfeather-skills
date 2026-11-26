// The target sets godot-dev's own operations select by change: tests, check scenarios, scripts.

import { files } from 'dev-runtime'

import { firstParty } from '../core/context.ts'
import { reached, referenceGraph, sourceOf } from '../game-tests/reference-graph.ts'
import { selectTests } from '../game-tests/select.ts'
import { affectedByReach } from '../scenario/affected.ts'
import { scenarioRecipes } from '../scenario/recipes.ts'
import type { Reach } from './reach.ts'
import type { Scope, Targets } from './select.ts'

/** Work done once per reach, shared by every candidate asked within it. */
function perReach<V>(make: (scope: Scope) => V): (scope: Scope) => V {
  const made = new WeakMap<Reach, V>()
  return (scope) => {
    let value = made.get(scope.reach)
    if (value === undefined) {
      value = make(scope)
      made.set(scope.reach, value)
    }
    return value
  }
}

const testGraph = perReach(({ ctx }) => {
  const graph = referenceGraph(ctx.ws)
  return { graph, autoloads: reached(graph, ['project.godot']) }
})

/**
 * The GUT tests: each reads what it loads (res:// paths, uids and class_names, transitively) and
 * what the autoloads and project settings load, which every test does.
 */
const tests: Targets<string> = {
  noun: 'test',
  candidates: ({ ctx }) => selectTests(ctx, []),
  reads: (test, scope) => {
    const { graph, autoloads } = testGraph(scope)
    const loads = reached(graph, [test])
    return { has: (path) => loads.has(sourceOf(path)) || autoloads.has(sourceOf(path)) }
  },
}

const checkFiles = perReach(({ ctx, reach }) => {
  const recipes = scenarioRecipes(ctx)
  const found = affectedByReach(ctx, reach, recipes)
  return new Map(found.scenarios.map(({ name, files }) => [name, new Set(files)]))
})

/**
 * The scenarios scenario affected picks from (registered recipes not marked sweep): each reads what
 * it gives them, by declared coverage, its run's loads, the smoke suite for a file every check
 * loads, and its manifest entry.
 */
const checkScenarios: Targets<string> = {
  noun: 'check scenario',
  candidates: ({ ctx }) =>
    Object.entries(scenarioRecipes(ctx))
      .filter(([, recipe]) => recipe.sweep !== true)
      .map(([name]) => name),
  reads: (name, scope) => checkFiles(scope).get(name) ?? new Set<string>(),
}

/**
 * The first-party GDScript files: each reads only itself, whether Godot loads it or not, since
 * format and lint read every one a full check does.
 */
const scripts: Targets<string> = {
  noun: 'script',
  paths: 'kept',
  candidates: ({ ctx }) => files(ctx.ws).filter((path) => firstParty(path) && path.endsWith('.gd')),
  reads: (script) => ({ has: (path) => path === script }),
}

/** The targets godot-dev's own operations select by change. */
export const targets = { tests, checkScenarios, scripts } as const
