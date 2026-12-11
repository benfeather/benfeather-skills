import { git, listJobs } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { entryPointPath } from '../../src/entry-point.ts'
import { workspace } from '../../src/core/context.ts'
import { loggedEngine } from './fake-engine.ts'
import { defined } from './fixtures.ts'
import { land, type Repos, repos } from './merge-repos.ts'

/**
 * Repos whose master holds GUT and three tests: fail_test (which the stand-in engine fails) loads
 * game/clock.gd, fine_test and peer_test load game/net.gd. Returns them with the env that runs test
 * for real, and the GUT runs its engine logged.
 * @returns The test step.
 */
export function withTests(): {
  r: Repos
  env: { GODOT: string; REAL_GODOT_CLI: string }
  gutRuns: () => string[]
} {
  const r = repos()
  land(r, 'addons/gut/gut_cmdln.gd', 'extends SceneTree\n')
  land(r, 'game/clock.gd', 'extends Node\n')
  land(r, 'game/net.gd', 'extends Node\n')
  land(
    r,
    'tests/clock/fail_test.gd',
    'extends GutTest\nconst C := preload("res://game/clock.gd")\n',
  )
  land(r, 'tests/net/fine_test.gd', 'extends GutTest\nconst N := preload("res://game/net.gd")\n')
  land(r, 'tests/net/peer_test.gd', 'extends GutTest\nconst N := preload("res://game/net.gd")\n')
  git(r.wt, ['merge', '-q', '--no-edit', r.into])
  const engine = loggedEngine(r.f.dir)
  const env = {
    GODOT: engine.path,
    REAL_GODOT_CLI: `${process.execPath} ${entryPointPath('cli')}`,
  }
  return { r, env, gutRuns: engine.gutRuns }
}

/** The GUT step of a merge's report: the tests it chose, and the job whose pass it returned. */
const testStep = z.looseObject({ tests: z.array(z.string()), reused: z.string().optional() })
/**
 * The GUT step of a merge's report, which it must have.
 * @param data - A merge's data.
 * @returns The GUT step of a merge's report.
 */
export const testsOf = (data: unknown): z.infer<typeof testStep> =>
  defined(z.looseObject({ tests: testStep.nullable() }).parse(data).tests)

/**
 * The job merge's run of merge-tests kept in the worktree's store.
 * @param r - The repositories.
 * @returns The job merge's run of merge-tests kept in the worktree's store.
 */
export const testJob = (r: Repos): string =>
  defined(listJobs(workspace(r.wt)).find((job) => job.operation === 'merge-tests')).id
