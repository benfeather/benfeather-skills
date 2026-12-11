import { git } from '@benfeather-skills/engine-runtime'

import type { ScenarioInput } from '../../src/scenario/plan.ts'
import type { useFixtures } from './fixtures.ts'
import { standInEngine, type StandIn } from './pass-fixture.ts'

const solo = { args: [], alone: true, early: 0, late: null, lateWait: 1 }

/** The pair's checkout: its fixture, the commit before the change, and its stand-in engine. */
export type ChangedPair = StandIn & {
  readonly f: ReturnType<ReturnType<typeof useFixtures>>
  readonly base: string
  readonly recipes: Readonly<Record<'a' | 'b', object>>
}

/**
 * A checkout whose two checks, `a` and `b`, each cover a game script, both changed since `base`,
 * their recipes set `alone`; its stand-in engine's every copy runs no check, so each play fails.
 * @param setup - The setup.
 * @param alone - Whether alone.
 * @returns A checkout whose two checks, `a` and `b`, each cover a game script, both changed since
 *   `base`.
 */
export function changedPair(setup: ReturnType<typeof useFixtures>, alone = true): ChangedPair {
  const recipe = { ...solo, alone }
  const recipes = {
    a: { ...recipe, script: 'tests/scenarios/a.gd', covers: ['game/a.gd'] },
    b: { ...recipe, script: 'tests/scenarios/b.gd', covers: ['game/b.gd'] },
  }
  const f = setup({
    'project.godot': '[application]\n',
    'game/a.gd': 'extends Node\n',
    'game/b.gd': 'extends Node\n',
    'tests/scenarios/drive.gd': 'extends SceneTree\n',
    'tests/scenarios/a.gd': 'extends Node\n',
    'tests/scenarios/b.gd': 'extends Node\n',
    'tests/scenarios/recipes.json': JSON.stringify(recipes),
  })
  const base = git(f.ws.root, ['rev-parse', 'HEAD'])
  f.write('game/a.gd', 'extends Node\n\nvar a := 1\n')
  f.write('game/b.gd', 'extends Node\n\nvar b := 1\n')
  git(f.ws.root, ['-c', 'core.hooksPath=/dev/null', 'commit', '-qam', 'Change both'])
  return { f, base, recipes, ...standInEngine(f, 'echo "Scenario: 0 checks, 0 failures"') }
}

/**
 * The input of scenario run --since `since`, every other option at its default.
 * @param since - Where the change starts.
 * @returns The input of scenario run.
 */
export const sinceInput = (since: string): ScenarioInput => ({
  names: [],
  since,
  forward: [],
  repeat: 1,
  port: 0,
  plan: false,
  wait: 0,
  godotArgs: [],
  fresh: false,
  overwrite: false,
})
