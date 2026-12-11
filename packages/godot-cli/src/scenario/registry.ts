import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import type { Workspace } from '@benfeather-skills/engine-runtime'

import { config } from '../core/config.ts'
import { localPath } from '../core/context.ts'
import { scenarioRecipes } from './recipes.ts'

/**
 * The line, on its own in a script's header, that marks a script in the manifest's folder as a
 * helper (a base, the runner's tap, a shared table) rather than a scenario, so it needs no recipe.
 */
export const HELPER_MARK = '# scenario: helper'

const marked = new RegExp(`^${HELPER_MARK}$`, 'mu')

/**
 * Each GDScript in the scenario manifest's folder that is neither a recipe's script, the runner, a
 * test (the tests suffix), nor marked a helper: a scenario nothing offers or runs by name.
 * @param ws - The checkout.
 * @returns Each GDScript in the scenario manifest's folder that is neither a recipe's script, the
 *   runner, a test.
 */
export function unregisteredScenarios(ws: Workspace): string[] {
  const profile = config(ws)
  if (!profile.scenarios) return []
  const folder = dirname(profile.scenarios.manifest)
  const known = new Set([
    profile.scenarios.runner,
    ...Object.values(scenarioRecipes({ ws })).map((r) => r.script),
  ])
  return readdirSync(localPath(ws, folder, true))
    .filter((name) => name.endsWith('.gd') && !name.endsWith(profile.tests.suffix))
    .map((name) => join(folder, name))
    .filter((path) => !known.has(path) && !marked.test(readFileSync(localPath(ws, path), 'utf8')))
    .map((path) => `${path}: no recipe and no "${HELPER_MARK}" line`)
}
