import { describe, expect, it } from 'vitest'

import { checkout } from '../src/checkout.ts'
import { runLog, runRequest, type Session } from '../src/execute.ts'
import { runBlender } from '../src/runs.ts'
import { fakeBlender, session } from './fake.ts'
import { testMachine } from './held.ts'

/**
 * `s`'s run of the script `name`, admitted on `machine`, its report or its failure's code.
 * @param s - The session.
 * @param name - The script.
 * @param machine - The machine admission reads.
 * @returns The report, or the failure's code.
 */
function runOn(s: Readonly<Session>, name: string, machine = testMachine()) {
  const ws = checkout(s.cwd)
  const request = runRequest({ kind: 'run', script: name, args: [], gpu: false }, s.cwd)
  const ctx = { ws, cwd: s.cwd, env: s.env, signal: s.signal, log: runLog(ws, 'run'), machine }
  return runBlender(ctx, request)
}

describe("a run's memory", () => {
  it('waits out a dip under the memory floor that recovers, then runs', async () => {
    const s = session(fakeBlender())
    const env = { ...s.env, BLENDER_CLI_MEMORY_FLOOR_GB: '4' }
    const report = await runOn({ ...s, env }, 'make.py', testMachine({ availableGB: [1, 1, 31] }))
    expect(report.exitCode).toBe(0)
    expect(report.slotWaitMs).toBeGreaterThan(0)
  })

  it('fails LOW_MEMORY, retryable, when the dip outlasts its wait', async () => {
    const s = session(fakeBlender())
    const env = { ...s.env, BLENDER_CLI_MEMORY_FLOOR_GB: '4', ENGINE_RUNTIME_SLOT_WAIT: '5' }
    await expect(
      runOn({ ...s, env }, 'make.py', testMachine({ availableGB: [1] })),
    ).rejects.toMatchObject({ code: 'LOW_MEMORY', retryable: true })
  })

  it("notes a claim over the machine's whole engine memory in its report (#213)", async () => {
    const s = session(fakeBlender())
    const fits = await runOn(
      { ...s, env: { ...s.env, ENGINE_RUNTIME_MEMORY_BUDGET_GB: '64' } },
      'make.py',
    )
    const over = await runOn(
      { ...s, env: { ...s.env, ENGINE_RUNTIME_MEMORY_BUDGET_GB: '1' } },
      // Another script, so it claims no less for what the first was seen to hold
      'r.py',
    )
    expect(fits.note).toBeUndefined()
    expect(over.note).toEqual(expect.any(String))
  })
})
