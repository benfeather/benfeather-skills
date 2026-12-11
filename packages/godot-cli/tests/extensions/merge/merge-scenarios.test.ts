import { git } from '@benfeather-skills/engine-runtime'
// merge's choice of the scenarios a branch plays before it lands: those its diff affects, with the
// whole smoke suite added where discovery is blind and the sweeps it reaches given --sweeps.
import { afterEach, expect, it } from 'vitest'

import { workspace } from '../../../src/core/context.ts'
import { Job } from '../../../src/core/jobs.ts'
import { addSuite, chooseScenarios } from '../../../src/extensions/merge/merge-scenarios.ts'
import type { Affected } from '../../../src/scenario/affected-scenarios.ts'
import { defined } from '../../support/fixtures.ts'
import { cleanup, commit, gateRuns, land, merge, repos } from '../../support/merge-repos.ts'

afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

const smoke = ['grey_box', 'sentry']
const smokeWhen = ['game/main/**', 'project.godot', 'tests/scenarios/**', 'tools/**']

/**
 * What scenario affected says of each path: hive.gd is the hive check's and the swarm sweep's,
 * every check loads the lobby (adding the smoke suite), docs are apart.
 * @param paths - The paths.
 * @returns What scenario affected says of each path.
 */
function affected(paths: readonly string[]): Affected {
  const hive = paths.filter((path) => path.startsWith('game/hive/'))
  const lobby = paths.filter((path) => path === 'game/lobby.gd')
  return {
    scenarios: [
      ...smoke.flatMap((name) =>
        lobby.length > 0 ? [{ name, files: lobby, why: ['smoke' as const] }] : [],
      ),
      ...(hive.length > 0 ? [{ name: 'hive', files: hive, why: ['covers' as const] }] : []),
    ],
    everyScenario: lobby,
    ...(lobby.length > 0 ? { everyScenarioFallback: 'smoke' as const } : {}),
    noScenario: paths.filter((path) => path.startsWith('docs/')),
    sweeps: hive.length > 0 ? [{ name: 'swarm', files: hive }] : [],
  }
}

const choose = (paths: readonly string[], forced = false, sweeps = false) =>
  chooseScenarios({ paths, smoke, smokeWhen, forced, sweeps, affected })

it('a diff of docs alone plays no scenario, and says why', () => {
  const choice = choose(['docs/agents/orchestrator.md', 'README.md'])
  expect(choice).toMatchObject({ suite: null, scenarios: [] })
  expect(choice.reason).toContain('No scenario')
})

it('no changed path plays no scenario, asking discovery nothing', () => {
  const choice = chooseScenarios({
    paths: [],
    smoke,
    smokeWhen,
    forced: false,
    sweeps: false,
    affected: () => {
      throw new Error('asked')
    },
  })
  expect(choice).toMatchObject({ suite: null, scenarios: [] })
})

it('a file every check loads, with no smoke suite to fall back on, names the paths and all checks', () => {
  const choice = chooseScenarios({
    paths: ['game/a.gd', 'game/b.gd'],
    smoke,
    smokeWhen,
    forced: false,
    sweeps: false,
    affected: (paths) => ({
      scenarios: [{ name: 'hive', files: paths, why: ['loads'] }],
      everyScenario: paths,
      everyScenarioFallback: 'all',
      noScenario: [],
      sweeps: [],
    }),
  })
  expect(choice.scenarios).toEqual(['hive'])
  expect(choice.reason).toContain('game/a.gd (and 1 more)')
  expect(choice.reason).toContain('all check scenarios')
})

it('a feature script plays the checks scenario affected names for it, not the suite or a sweep', () => {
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

it('a smokeWhen path adds the whole smoke suite to the checks the rest of the diff reaches', () => {
  const choice = choose(['docs/hive.md', 'game/hive/queen.gd', 'game/main/main.gd'])
  expect(choice.suite).toBe('smoke')
  expect(choice.scenarios).toEqual(expect.arrayContaining([...smoke, 'hive']))
  expect(choice.reason).toContain('game/main/main.gd')
  expect(choice.reason).toContain('hive')
})

it('a file every scenario loads plays the smoke suite and the checks covering the rest', () => {
  const choice = choose(['game/lobby.gd', 'game/hive/queen.gd'])
  expect(choice.suite).toBe('smoke')
  expect(choice.scenarios).toEqual(expect.arrayContaining([...smoke, 'hive']))
})

it('forced, any diff plays the whole smoke suite, and the checks the diff reaches beside it', () => {
  const docs = choose(['docs/hive.md'], true)
  expect(docs).toMatchObject({ suite: 'smoke', scenarios: smoke })
  expect(docs.reason).toContain('--smoke')
  expect(choose(['game/hive/queen.gd'], true).scenarios).toEqual(
    expect.arrayContaining([...smoke, 'hive']),
  )
})

it('--sweeps adds the sweeps scenario affected names for the diff, once each', () => {
  const choice = choose(['game/hive/queen.gd', 'game/hive/drone.gd'], false, true)
  expect(choice.scenarios).toEqual(expect.arrayContaining(['hive', 'swarm']))
  expect(new Set(choice.scenarios).size).toBe(choice.scenarios.length)
  expect(choice.reason).toContain('swarm')
})

it('--sweeps on a diff that reaches no sweep adds none, and says so', () => {
  const choice = choose(['docs/hive.md'], false, true)
  expect(choice.scenarios).toEqual([])
  expect(choice.reason).toContain('--sweeps')
})

it('without smokeWhen in the profile, every change plays the whole smoke suite', () => {
  const choice = chooseScenarios({
    paths: ['docs/a.md'],
    smoke,
    smokeWhen: ['**'],
    forced: false,
    sweeps: false,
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
 * @returns A profile with a smoke suite and smokeWhen, recipe a covering game/ and the sweep s
 *   covering it too, on master.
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
  land(r, 'godot-cli.json', JSON.stringify({ version: 1, devShell: 'none', scenarios }))
  return r
}

it("merge check plays the branch's affected scenarios, no sweep unasked, and says which and why", async () => {
  const r = profiled()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  const result = await merge(r, {})
  expect(result.error).toBeNull()
  expect(gateRuns(r)).toContain('scenario run a --json')
  expect(result.data).toMatchObject({ scenarios: { suite: null, scenarios: ['a'] } })
})

it('the earlier runs a scenario pass reused are kept as evidence', async () => {
  const r = profiled()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  const earlier = new Job(workspace(r.wt), 'scenario run', {})
  earlier.finish('passed', {})
  const id = earlier.record.id
  const said = { version: 1, ok: true, operation: 'scenario run', jobId: null, error: null }
  const data = { runs: [{ reused: id }, {}] }
  const result = await merge(
    r,
    {},
    { FAKE_SMOKE_DOES: `echo '${JSON.stringify({ ...said, data })}'` },
  )
  expect(result.error).toBeNull()
  expect(result.data).toMatchObject({ jobs: [id] })
})

it("merge check plays a recipe the branch's manifest edits", async () => {
  const r = profiled()
  const recipe = { args: ['--fast'], alone: false, early: 0, late: null, lateWait: 1 }
  const manifest = {
    a: { ...recipe, script: 'a.gd', covers: ['game/'] },
    s: { ...recipe, script: 's.gd', covers: ['game/'], sweep: true },
    shot: { ...recipe, args: [], script: 'shot.gd', shots: true },
  }
  // The branch starts from the profiled target, as one cut after it would.
  git(r.wt, ['merge', '-q', '--ff-only', git(r.root, ['branch', '--show-current'])])
  commit(r.wt, 'recipes.json', JSON.stringify(manifest))
  const result = await merge(r, {})
  expect(result.error).toBeNull()
  expect(result.data).toMatchObject({ scenarios: { scenarios: ['a'] } })
})

it('merge check plays no scenario for a docs-only branch; --smoke plays the suite anyway', async () => {
  const r = profiled()
  commit(r.wt, 'docs/a.md', '# A\n')
  const result = await merge(r, {})
  expect(result.error).toBeNull()
  expect(result.data).toMatchObject({ scenarios: { suite: null, scenarios: [] } })
  expect(gateRuns(r).filter((run) => run.startsWith('scenario'))).toEqual([])
  const other = profiled()
  commit(other.wt, 'docs/a.md', '# A\n')
  const forced = await merge(other, { smoke: true })
  expect(forced.error).toBeNull()
  expect(gateRuns(other)).toContain('scenario run a b --json')
})

it('merge --sweeps plays the sweeps the diff reaches beside its checks, in one run', async () => {
  const r = profiled()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  const result = await merge(r, { sweeps: true })
  expect(result.error).toBeNull()
  expect(gateRuns(r)).toContain('scenario run a s --json')
  expect(result.data).toMatchObject({ scenarios: { scenarios: ['a', 's'] } })
})

it('a branch holding master already still passes the gate and plays its scenarios', async () => {
  const r = profiled()
  git(r.wt, ['merge', '-q', '--no-edit', r.into])
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  const result = await merge(r, {})
  expect(result.error).toBeNull()
  expect(gateRuns(r)).toEqual(['verify --json', 'scenario run a --json'])
  expect(result.data).toMatchObject({ scenarios: { suite: null, scenarios: ['a'] } })
})

it('--suite plays that profile suite, shot scenarios included, even when the diff calls for none', async () => {
  const r = profiled()
  commit(r.wt, 'docs/a.md', '# A\n')
  const result = await merge(r, { suite: 'always' })
  expect(result.error).toBeNull()
  const played = gateRuns(r).filter((run) => run.startsWith('scenario run'))
  expect(played).toHaveLength(1)
  expect(defined(played[0]).split(' ')).toEqual(expect.arrayContaining(['shot', 'a']))
  expect(result.data).toMatchObject({ scenarios: { addedSuite: 'always' } })
})

it('an unknown --suite stops before it plays, naming the suites the profile has', async () => {
  const r = profiled()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  const result = await merge(r, { suite: 'nightly' })
  expect(result.error?.code).toBe('UNKNOWN_SUITE')
  expect(result.error?.message).toContain('always')
})

it('a file its scenarios leave in the worktree stops the merge before its push, named', async () => {
  const r = profiled()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  const result = await merge(r, {}, { FAKE_SMOKE_DOES: 'echo stray > notes.txt' })
  expect(result.error?.code).toBe('UNCOMMITTED_CHANGES')
  expect(result.error?.message).toContain('Its scenarios left')
})
