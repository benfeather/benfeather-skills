// The target sets godot-cli's own operations select by change: tests, check scenarios, scripts.

import { files } from '@benfeather-skills/engine-runtime'

import { firstParty } from '../core/context.ts'
import { reached, referenceGraph, sourceOf } from '../game-tests/reference-graph.ts'
import { selectTests } from '../game-tests/select.ts'
import { affectedByReach } from '../scenario/affected.ts'
import { checksOf, scenarioRecipes } from '../scenario/recipes.ts'
import { readBefore, type Reach } from './reach.ts'
import type { Scope, Targets } from './select.ts'

/**
 * Work done once per reach, shared by every candidate asked within it.
 * @param make - The make.
 * @returns What it gives.
 */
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
 * what the autoloads and project settings load, which every test does, and of the files the change
 * deleted, those it or they loaded before the change (readBefore).
 */
const tests: Targets<string> = {
  noun: 'test',
  candidates: ({ ctx }) => selectTests(ctx, []),
  reads: (test, scope) => {
    const { graph, autoloads } = testGraph(scope)
    const loads = reached(graph, [test])
    const lost = readBefore(scope.reach, ['project.godot', test])
    return {
      has: (path) => [loads, autoloads, lost].some((read) => read.has(sourceOf(path))),
    }
  },
}

const checkFiles = perReach(({ ctx, reach }) => {
  const found = affectedByReach(ctx, reach)
  return new Map(found.scenarios.map(({ name, files: read }) => [name, new Set(read)]))
})

/**
 * The scenarios scenario affected picks from (registered recipes not marked sweep): each reads what
 * it gives them, by declared coverage, its run's loads, the smoke suite for a file every check
 * loads, and its manifest entry.
 */
const checkScenarios: Targets<string> = {
  noun: 'check scenario',
  candidates: ({ ctx }) => Object.keys(checksOf(scenarioRecipes(ctx))),
  reads: (name, scope) => checkFiles(scope).get(name) ?? new Set<string>(),
}

/**
 * The first-party GDScript files: each reads itself, whether Godot loads it or not, since format
 * and lint read every one a full check does, and the deleted files it loaded before the change,
 * whose class or path it may still name (readBefore).
 */
const scripts: Targets<string> = {
  noun: 'script',
  paths: 'kept',
  candidates: ({ ctx }) => files(ctx.ws).filter((path) => firstParty(path) && path.endsWith('.gd')),
  reads: (script, { reach }) => {
    const lost = readBefore(reach, [script])
    return { has: (path) => path === script || lost.has(sourceOf(path)) }
  },
}

/** The targets godot-cli's own operations select by change. */
export const targets = { tests, checkScenarios, scripts } as const
