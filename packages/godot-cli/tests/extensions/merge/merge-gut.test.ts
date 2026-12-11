// merge check runs the GUT tests a branch's diff reaches, through the real merge-tests on the
// stand-in engine, and refuses a branch whose tests fail.
import { renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { git, listJobs } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'
import { z } from 'zod'

import { entryPointPath } from '../../../src/entry-point.ts'
import { workspace } from '../../../src/core/context.ts'
import { loggedEngine } from '../../support/fake-engine.ts'
import { defined, inNamespace } from '../../support/fixtures.ts'
import { cleanup, commit, land, merge, repos } from '../../support/merge-repos.ts'
import { textOf } from '../../support/text-of.ts'

afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

/**
 * Repos whose master holds GUT and three tests: fail_test (which the stand-in engine fails) loads
 * game/clock.gd, fine_test and peer_test load game/net.gd. Returns them with the env that runs test
 * for real, and the GUT runs its engine logged.
 * @returns The test step.
 */
function withTests() {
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
const testsOf = (data: unknown) =>
  defined(z.looseObject({ tests: testStep.nullable() }).parse(data).tests)

/**
 * The job merge's run of merge-tests kept in the worktree's store.
 * @param r - The repositories.
 * @returns The job merge's run of merge-tests kept in the worktree's store.
 */
const testJob = (r: ReturnType<typeof repos>) =>
  defined(listJobs(workspace(r.wt)).find((job) => job.operation === 'merge-tests')).id

inNamespace(
  'a branch whose diff reaches a failing GUT test is refused, naming the test',
  async () => {
    const { r, env } = withTests()
    commit(r.wt, 'game/clock.gd', 'extends Node\nvar tick := 0\n')
    const result = await merge(r, {}, env)
    expect(result.error?.code).toBe('TESTS_FAILED')
    expect(result.error?.message).toContain('fail_test.test_breaks')
    expect(result.error?.message).toContain(
      'It ran 1 of 3 tests: the other 2 are picked by none of game/clock.gd.',
    )
    expect(result.error?.retryable).toBe(false)
    expect(result.error?.details).toMatchObject({ state: 'tests-failed' })
  },
  60_000,
)

inNamespace(
  'a rerun on the same merged tree returns the pass its tests gave, in one GUT run, naming its job',
  async () => {
    const { r, env, gutRuns } = withTests()
    commit(r.wt, 'game/net.gd', 'extends Node\nvar peers := 0\n')
    const first = await merge(r, {}, env)
    expect(first.error).toBeNull()
    expect(testsOf(first.data).reused).toBeUndefined()
    // Both tests the diff reaches play in one GUT run.
    expect(gutRuns()).toHaveLength(1)
    expect(gutRuns()[0]).toMatch(/fine_test\.gd.*peer_test\.gd|peer_test\.gd.*fine_test\.gd/u)
    const job = testJob(r)
    const landed = await merge(r, {}, env)
    expect(landed.error).toBeNull()
    expect(gutRuns()).toHaveLength(1)
    expect(testsOf(landed.data).reused).toBe(job)
    expect(textOf('merge check', landed.data).split('\n')).toContain(
      `Ran no GUT tests: job ${job} passed the same ones (fine_test, peer_test) on this tree; the diff reaches 2 of 3 tests: the other 1 is picked by none of game/net.gd.`,
    )
  },
  60_000,
)

inNamespace(
  "a whole-run cap or an engine from the worktree's own .env is another verdict, so the tests run again",
  async () => {
    const { r, env, gutRuns } = withTests()
    commit(r.wt, 'game/net.gd', 'extends Node\nvar peers := 0\n')
    const other = loggedEngine(join(r.f.dir, 'other-engine'))
    // godot-cli in the worktree loads its .env, which git ignores there: the engine comes from it
    // alone, as the merge's own environment names none.
    writeFileSync(join(r.root, '.git/info/exclude'), '.env\n')
    const held = (dotenv: string) => {
      writeFileSync(join(r.wt, '.env'), dotenv)
      return merge(r, {}, { ...env, GODOT: undefined })
    }
    await held(`GODOT=${env.GODOT}\n`)
    expect(gutRuns()).toHaveLength(1)
    const relimited = await held(`GODOT=${env.GODOT}\nCHECK_TEST_LIMIT=500\n`)
    expect(relimited.error).toBeNull()
    expect(testsOf(relimited.data).reused).toBeUndefined()
    expect(gutRuns()).toHaveLength(2)
    const reengined = await held(`GODOT=${other.path}\nCHECK_TEST_LIMIT=500\n`)
    expect(testsOf(reengined.data).reused).toBeUndefined()
    expect(other.gutRuns()).toHaveLength(1)
    // The same settings again are the same verdict.
    const again = await held(`GODOT=${other.path}\nCHECK_TEST_LIMIT=500\n`)
    expect(testsOf(again.data).reused).toBeDefined()
    expect(gutRuns().length + other.gutRuns().length).toBe(3)
  },
  60_000,
)

inNamespace(
  "the worktree's .env outranks the merge's environment; its keys are in the pass's key, a session's variables aren't",
  async () => {
    const { r, env, gutRuns } = withTests()
    commit(r.wt, 'game/net.gd', 'extends Node\nvar peers := 0\n')
    writeFileSync(join(r.root, '.git/info/exclude'), '.env\n')
    // The merge's own environment sets a cap and a session id; the worktree's .env sets the cap too.
    const held = (dotenv: string, flag: string) => {
      writeFileSync(join(r.wt, '.env'), dotenv)
      const inherited = { ...env, CHECK_TEST_LIMIT: '999', AGENT_SESSION: flag }
      return merge(r, {}, inherited)
    }
    await held('CHECK_TEST_LIMIT=500\n', 'a')
    expect(gutRuns()).toHaveLength(1)
    // The worktree's cap changed: the inherited 999 must not hide it from the key.
    const recapped = await held('CHECK_TEST_LIMIT=400\n', 'a')
    expect(testsOf(recapped.data).reused).toBeUndefined()
    expect(gutRuns()).toHaveLength(2)
    // A session's own variable, which another agent's merge sets differently, reuses the pass.
    const reflagged = await held('CHECK_TEST_LIMIT=400\n', 'b')
    expect(testsOf(reflagged.data).reused).toBeDefined()
    expect(gutRuns()).toHaveLength(2)
    // A flag the .env sets, which a test or autoload could read, is another verdict.
    const dotflagged = await held('CHECK_TEST_LIMIT=400\nDEBUG_SPAWNS=1\n', 'b')
    expect(testsOf(dotflagged.data).reused).toBeUndefined()
    expect(gutRuns()).toHaveLength(3)
    const again = await held('CHECK_TEST_LIMIT=400\nDEBUG_SPAWNS=1\n', 'c')
    expect(testsOf(again.data).reused).toBeDefined()
    expect(gutRuns()).toHaveLength(3)
  },
  60_000,
)

inNamespace(
  'imported assets committed without their .import files are refused before any check runs',
  async () => {
    const { r, env, gutRuns } = withTests()
    commit(r.wt, 'art/hull.png', 'png')
    commit(r.wt, 'lang/strings.csv', 'keys,en\n')
    const result = await merge(r, {}, env)
    expect(result.error?.code).toBe('IMPORT_FILE_MISSING')
    expect(result.error?.details).toMatchObject({ files: ['art/hull.png', 'lang/strings.csv'] })
    // No check ran, so none had a pass to return in its place.
    expect(listJobs(workspace(r.wt)).map((job) => job.operation)).not.toContain('verify')
    expect(gutRuns()).toEqual([])
  },
  60_000,
)

inNamespace(
  'a target that moved since a pass makes another merged tree, whose tests run again',
  async () => {
    const { r, env, gutRuns } = withTests()
    commit(r.wt, 'game/net.gd', 'extends Node\nvar peers := 0\n')
    await merge(r, {}, env)
    land(r, 'docs/notes.md', '# Notes\n')
    const landed = await merge(r, {}, env)
    expect(landed.error).toBeNull()
    expect(testsOf(landed.data).reused).toBeUndefined()
    expect(gutRuns()).toHaveLength(2)
  },
  60_000,
)

inNamespace(
  'files a GUT run leaves behind stop the merge, and keep no pass for a rerun to return',
  async () => {
    const { r, env, gutRuns } = withTests()
    commit(r.wt, 'game/net.gd', 'extends Node\nvar peers := 0\n')
    const stray = join(r.wt, 'stray.txt')
    const dirty = await merge(r, {}, { ...env, FAKE_ENGINE_WRITES: stray })
    expect(dirty.error?.code).toBe('UNCOMMITTED_CHANGES')
    expect(dirty.error?.message).toContain('Its GUT tests left')
    renameSync(stray, join(r.f.dir, 'stray.txt'))
    const clean = await merge(r, {}, env)
    expect(clean.error).toBeNull()
    expect(testsOf(clean.data).reused).toBeUndefined()
    expect(gutRuns()).toHaveLength(2)
  },
  60_000,
)

inNamespace(
  "a give-up on the machine keeps the run's code, details and retryable, and asks for a rerun",
  async () => {
    const { r, env } = withTests()
    commit(r.wt, 'game/net.gd', 'extends Node\nvar peers := 0\n')
    const busy = JSON.stringify({
      version: 1,
      ok: false,
      operation: 'test',
      jobId: 'child',
      data: null,
      error: {
        code: 'LOW_MEMORY',
        message: 'Only 1 GB of memory is available.',
        details: { availableGB: 1 },
        retryable: true,
      },
    })
    const result = await merge(r, {}, { ...env, FAKE_TEST_RESULT: busy })
    expect(result.error?.code).toBe('LOW_MEMORY')
    expect(result.error?.retryable).toBe(true)
    expect(result.error?.details).toMatchObject({
      state: 'gate-busy',
      details: { availableGB: 1 },
    })
    expect(result.error?.message).toContain('Only 1 GB of memory is available.')
    expect(result.error?.message).not.toContain('Fix it there')
  },
  60_000,
)

inNamespace(
  "a branch behind its target tests the merged tree, for the branch's changes alone",
  async () => {
    const { r, env } = withTests()
    // The target changes what the failing test loads; the branch, what the passing one does.
    land(r, 'game/clock.gd', 'extends Node\nvar tick := 0\n')
    commit(r.wt, 'game/net.gd', 'extends Node\nvar peers := 0\n')
    const landed = await merge(r, {}, env)
    expect(landed.error).toBeNull()
    expect(testsOf(landed.data).tests).toContain('tests/net/fine_test.gd')
    expect(testsOf(landed.data).tests).not.toContain('tests/clock/fail_test.gd')
    const checked = defined(
      z.looseObject({ checked: z.string().nullable() }).parse(landed.data).checked,
    )
    const run = listJobs(workspace(r.wt)).find((job) => job.operation === 'merge-tests')
    // The tests ran on the merge commit checked, which holds the target's change.
    expect(
      z.looseObject({ head: z.string().optional() }).optional().parse(run?.provenance)?.head,
    ).toBe(checked)
    expect(git(r.root, ['show', `${checked}:game/clock.gd`])).toContain('tick')
  },
  60_000,
)

it('a branch whose diff reaches no test runs none, and says so', async () => {
  const { r, env, gutRuns } = withTests()
  commit(r.wt, 'docs/notes.md', '# Notes\n')
  const result = await merge(r, {}, env)
  expect(result.data).toMatchObject({ tests: { tests: [] } })
  expect(gutRuns()).toHaveLength(0)
  expect(textOf('merge check', result.data).split('\n')).toContain(
    'Ran no GUT tests: the diff reaches 0 of 3 tests: Godot loads none of: docs/notes.md; change a file it loads, or name what to run.',
  )
})
