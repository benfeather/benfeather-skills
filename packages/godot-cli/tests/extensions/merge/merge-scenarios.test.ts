import { git } from 'dev-runtime'
// merge's choice of the scenarios a branch plays before it lands: those its diff affects, the
// whole smoke suite where discovery is blind, or none.
import { afterEach, expect, it } from 'vitest'

import { addSuite, chooseScenarios } from '../../../src/extensions/merge/merge-scenarios.ts'
import type { Affected } from '../../../src/scenario/affected.ts'
import { defined } from '../../support/fixtures.ts'
import {
  cleanup,
  commit,
  gateRuns,
  land,
  merge,
  originTip,
  pr,
  repos,
} from '../../support/merge-repos.ts'

afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

const smoke = ['grey_box', 'sentry']
const smokeWhen = ['game/main/**', 'project.godot', 'tests/scenarios/**', 'tools/**']

/** What scenario affected says of each path: hive.gd is the hive's, docs and the lobby are apart. */
function affected(paths: readonly string[]): Affected {
  const hive = paths.filter((path) => path.startsWith('game/hive/'))
  return {
    scenarios: hive.length > 0 ? [{ name: 'hive', files: hive }] : [],
    everyScenario: paths.filter((path) => path === 'game/lobby.gd'),
    noScenario: paths.filter((path) => path.startsWith('docs/')),
    sweeps: [],
  }
}

const choose = (paths: readonly string[], forced = false) =>
  chooseScenarios({ paths, smoke, smokeWhen, forced, affected })

it('a diff of docs alone plays no scenario, and says why', () => {
  const choice = choose(['docs/agents/orchestrator.md', 'README.md'])
  expect(choice).toMatchObject({ suite: null, scenarios: [] })
  expect(choice.reason).toContain('No scenario')
})

it('a feature script plays the scenarios scenario affected names for it, not the suite', () => {
  const choice = choose(['game/hive/queen.gd', 'docs/hive.md'])
  expect(choice).toMatchObject({ suite: null, scenarios: ['hive'] })
  expect(choice.reason).toContain('hive')
})

it('a path matching smokeWhen plays the whole smoke suite, naming the path and its glob', () => {
  const choice = choose(['tools/operations/merge.ts'])
  expect(choice).toMatchObject({ suite: 'smoke', scenarios: smoke })
  expect(choice.reason).toContain('tools/operations/merge.ts')
  expect(choice.reason).toContain('tools/**')
})

it('a diff mixing docs, a feature script and a smokeWhen path plays the whole smoke suite', () => {
  const choice = choose(['docs/hive.md', 'game/hive/queen.gd', 'game/main/main.gd'])
  expect(choice).toMatchObject({ suite: 'smoke', scenarios: smoke })
  expect(choice.reason).toContain('game/main/main.gd')
})

it('a file every scenario loads plays the whole smoke suite, as discovery names none', () => {
  expect(choose(['game/lobby.gd', 'game/hive/queen.gd'])).toMatchObject({ suite: 'smoke' })
})

it('forced, any diff plays the whole smoke suite', () => {
  const choice = choose(['docs/hive.md'], true)
  expect(choice).toMatchObject({ suite: 'smoke', scenarios: smoke })
  expect(choice.reason).toContain('--smoke')
})

it('without smokeWhen in the profile, every change plays the whole smoke suite', () => {
  const choice = chooseScenarios({
    paths: ['docs/a.md'],
    smoke,
    smokeWhen: ['**'],
    forced: false,
    affected,
  })
  expect(choice).toMatchObject({ suite: 'smoke' })
})

it('--suite adds its scenarios to the choice once each, naming the suite and keeping the reason', () => {
  const choice = choose(['game/hive/queen.gd'])
  const added = addSuite(choice, 'always', ['hive', 'shots'])
  expect(added.scenarios).toEqual(expect.arrayContaining(['hive', 'shots']))
  expect(new Set(added.scenarios).size).toBe(added.scenarios.length)
  expect(added).toMatchObject({ suite: null, addedSuite: 'always' })
  expect(added.reason).toContain(choice.reason)
  expect(added.reason).toContain('always')
})

/**
 * A profile with a smoke suite and smokeWhen, recipe a covering game/ and the sweep s covering it
 * too, on master.
 */
function profiled() {
  const r = repos()
  const scenarios = {
    manifest: 'recipes.json',
    runner: 'drive.gd',
    suites: { smoke: ['a', 'b'], always: ['shot', 'a'] },
    smokeWhen: ['tools/**'],
  }
  const recipe = { args: [], alone: false, early: 0, late: null, lateWait: 1 }
  land(
    r,
    'recipes.json',
    JSON.stringify({
      a: { ...recipe, script: 'a.gd', covers: ['game/'] },
      s: { ...recipe, script: 's.gd', covers: ['game/'], sweep: true },
      shot: { ...recipe, script: 'shot.gd', shots: true },
    }),
  )
  land(r, 'godot-dev.json', JSON.stringify({ version: 1, devShell: 'none', scenarios }))
  return r
}

it("merge plays the branch's affected scenarios, never a sweep, and says which and why", async () => {
  const r = profiled()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  const result = await merge(r, { ...pr, keep: true })
  expect(result.error).toBeNull()
  expect(gateRuns(r)).toContain('scenario run a --json')
  expect(result.data).toMatchObject({ scenarios: { suite: null, scenarios: ['a'] } })
})

it('merge plays no scenario for a docs-only branch; --smoke plays the suite anyway', async () => {
  const r = profiled()
  commit(r.wt, 'docs/a.md', '# A\n')
  const result = await merge(r, { ...pr, humanCheck: true })
  expect(result.error).toBeNull()
  expect(result.data).toMatchObject({ scenarios: { suite: null, scenarios: [] } })
  expect(gateRuns(r).filter((run) => run.startsWith('scenario'))).toEqual([])
  const other = profiled()
  commit(other.wt, 'docs/a.md', '# A\n')
  const forced = await merge(other, { ...pr, smoke: true, keep: true })
  expect(forced.error).toBeNull()
  expect(gateRuns(other)).toContain('scenario run smoke --json')
})

it('a branch holding master that its agent pushed itself still passes the gate and plays its scenarios', async () => {
  const r = profiled()
  git(r.wt, ['merge', '-q', '--no-edit', r.into])
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  git(r.wt, ['push', '-q', 'origin', 'agent'])
  const result = await merge(r, { ...pr, keep: true })
  expect(result.error).toBeNull()
  expect(gateRuns(r)).toEqual(['verify --json', 'scenario run a --json'])
  expect(result.data).toMatchObject({ scenarios: { suite: null, scenarios: ['a'] } })
})

it('--suite plays that profile suite, shot scenarios included, even when the diff calls for none', async () => {
  const r = profiled()
  commit(r.wt, 'docs/a.md', '# A\n')
  const result = await merge(r, { ...pr, suite: 'always', keep: true })
  expect(result.error).toBeNull()
  const played = gateRuns(r).filter((run) => run.startsWith('scenario run'))
  expect(played).toHaveLength(1)
  expect(defined(played[0]).split(' ')).toEqual(expect.arrayContaining(['shot', 'a']))
  expect(result.data).toMatchObject({ scenarios: { addedSuite: 'always' } })
})

it('an unknown --suite stops before the push, naming the suites the profile has', async () => {
  const r = profiled()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  const tip = originTip(r)
  const result = await merge(r, { ...pr, suite: 'nightly' })
  expect(result.error?.code).toBe('UNKNOWN_SUITE')
  expect(result.error?.message).toContain('always')
  expect(r.gh.prs()).toEqual([])
  expect(originTip(r)).toBe(tip)
})

it('a file its scenarios leave in the worktree stops the merge before its push, named', async () => {
  const r = profiled()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  const result = await merge(r, pr, { FAKE_SMOKE_DOES: 'echo stray > notes.txt' })
  expect(result.error?.code).toBe('UNCOMMITTED_CHANGES')
  expect(result.error?.message).toContain('Its scenarios left')
  expect(r.gh.prs()).toEqual([])
})
