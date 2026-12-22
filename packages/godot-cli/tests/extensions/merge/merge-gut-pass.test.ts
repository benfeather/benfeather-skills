// merge check keeps the pass a merged tree's GUT tests gave, and returns it for a rerun on the same
// tree under the same settings.
import { renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect } from 'vitest'

import { loggedEngine } from '../../support/fake-engine.ts'
import { inIsolation, testLimitMs } from '../../support/fixtures.ts'
import { cleanup, commit, land, merge } from '../../support/merge-repos.ts'
import { testJob, testsOf, withTests } from '../../support/merge-gut.ts'
import { textOf } from '../../support/text-of.ts'

afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

inIsolation(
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
  testLimitMs,
)

inIsolation(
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
  testLimitMs,
)

inIsolation(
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
  testLimitMs,
)

inIsolation(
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
  testLimitMs,
)

inIsolation(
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
  testLimitMs,
)
