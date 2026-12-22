// merge check runs the GUT tests a branch's diff reaches, through the real merge-tests on the
// stand-in engine, and refuses a branch whose tests fail.

import { git, listJobs } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'
import { z } from 'zod'

import { workspace } from '../../../src/core/context.ts'
import { defined, inIsolation, testLimitMs } from '../../support/fixtures.ts'
import { cleanup, commit, land, merge } from '../../support/merge-repos.ts'
import { testsOf, withTests } from '../../support/merge-gut.ts'
import { textOf } from '../../support/text-of.ts'

afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

inIsolation(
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
  testLimitMs,
)

inIsolation(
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
  testLimitMs,
)

inIsolation(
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
  testLimitMs,
)

inIsolation(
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
  testLimitMs,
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
