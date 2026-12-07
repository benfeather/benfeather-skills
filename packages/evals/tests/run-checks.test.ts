import { describe, expect, it } from 'vitest'

import { spawnExec } from '../src/exec.ts'
import { loadFixture } from '../src/load-fixture.ts'
import { runChecks } from '../src/run-checks.ts'
import { GREET_FIX, loadGreet, STUB_GH } from './harness-fixtures.ts'

/** Real commands in the test's own environment. */
const CONTEXT = { exec: spawnExec, parentEnv: Bun.env }

describe('runChecks', () => {
  it('passes every check against a diff that does the task', async () => {
    const { fixture } = await loadGreet()
    const results = await runChecks(fixture, GREET_FIX, CONTEXT)
    expect(results.map(({ name }) => name)).toEqual(fixture.checks.map(({ name }) => name))
    expect(results.every(({ passed }) => passed)).toBe(true)
  })

  it('fails a check against an empty diff, which leaves the task undone', async () => {
    const { fixture } = await loadGreet()
    const results = await runChecks(fixture, '', CONTEXT)
    expect(results.some(({ passed }) => !passed)).toBe(true)
  })

  it('fails with a command error when the diff does not apply', async () => {
    const { fixture } = await loadGreet()
    await expect(
      runChecks(fixture, GREET_FIX.replace('world!"\n+', 'planet!"\n+'), CONTEXT),
    ).rejects.toMatchObject({ reason: 'command-failed' })
  })

  it('runs a check script from the fixture, telling it the worktree and the fixture', async () => {
    const results = await runChecks(await loadFixture(STUB_GH, spawnExec), '', CONTEXT)
    expect(results.every(({ passed }) => passed)).toBe(true)
  })
})
