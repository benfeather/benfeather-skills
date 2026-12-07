import { describe, expect, it } from 'vitest'

import { spawnExec } from '../src/exec.ts'
import { runChecks } from '../src/run-checks.ts'
import { GREET_FIX, loadGreet } from './harness-fixtures.ts'

describe('runChecks', () => {
  it('passes every check against a diff that does the task', async () => {
    const { fixture } = await loadGreet()
    const results = await runChecks(fixture, GREET_FIX, spawnExec)
    expect(results.map(({ name }) => name)).toEqual(fixture.checks.map(({ name }) => name))
    expect(results.every(({ passed }) => passed)).toBe(true)
  })

  it('fails a check against an empty diff, which leaves the task undone', async () => {
    const { fixture } = await loadGreet()
    const results = await runChecks(fixture, '', spawnExec)
    expect(results.some(({ passed }) => !passed)).toBe(true)
  })

  it('fails with a command error when the diff does not apply', async () => {
    const { fixture } = await loadGreet()
    await expect(
      runChecks(fixture, GREET_FIX.replace('world!"\n+', 'planet!"\n+'), spawnExec),
    ).rejects.toMatchObject({ reason: 'command-failed' })
  })
})
