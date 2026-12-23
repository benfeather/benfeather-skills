import { relative } from 'node:path'

import { describe, expect, it } from 'vitest'

import { spawnExec } from '../src/exec.ts'
import { loadFixture } from '../src/load-fixture.ts'
import { runChecks } from '../src/run-checks.ts'
import { GREET_FIX, loadGreet, STUB_GH } from './harness-fixtures.ts'

/** Real commands in the test's own environment. */
const CONTEXT = { exec: spawnExec, parentEnv: Bun.env }

/** A run folder; nothing reads it unless a check does. */
const RUN_DIR = '/runs/synthetic-greet/one-run'

describe('runChecks', () => {
  it('passes every check against a diff that does the task', async () => {
    const { fixture } = await loadGreet()
    const results = await runChecks(fixture, { dir: RUN_DIR, diff: GREET_FIX }, CONTEXT)
    expect(results.map(({ name }) => name)).toEqual(fixture.checks.map(({ name }) => name))
    expect(results.every(({ passed }) => passed)).toBe(true)
  })

  it('fails a check against an empty diff, which leaves the task undone', async () => {
    const { fixture } = await loadGreet()
    const results = await runChecks(fixture, { dir: RUN_DIR, diff: '' }, CONTEXT)
    expect(results.some(({ passed }) => !passed)).toBe(true)
  })

  it('fails with a command error when the diff does not apply', async () => {
    const { fixture } = await loadGreet()
    const diff = GREET_FIX.replace('world!"\n+', 'planet!"\n+')
    await expect(runChecks(fixture, { dir: RUN_DIR, diff }, CONTEXT)).rejects.toMatchObject({
      reason: 'command-failed',
    })
  })

  it('runs a check script from the fixture, telling it the worktree and the fixture', async () => {
    const fixture = await loadFixture(STUB_GH, spawnExec)
    const results = await runChecks(fixture, { dir: RUN_DIR, diff: '' }, CONTEXT)
    expect(results.every(({ passed }) => passed)).toBe(true)
  })

  it('tells a check the run’s absolute folder, given a relative one', async () => {
    const { fixture } = await loadGreet()
    const checks = [{ name: 'sees its run', run: `test "$EVALS_RUN" = '${RUN_DIR}'` }]
    const dir = relative(process.cwd(), RUN_DIR)
    const results = await runChecks({ ...fixture, checks }, { dir, diff: '' }, CONTEXT)
    expect(results).toEqual([{ name: 'sees its run', passed: true, exitCode: 0 }])
  })
})
