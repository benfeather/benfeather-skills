// Free disk space: doctor's warning, with what uses it, and the floor runs refuse to start under.
import { existsSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { git } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'
import { z } from 'zod'

import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { runDoctor } from '../support/doctor-run.ts'
import { fixture } from '../support/fixtures.ts'

await loadOperations()

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})
function setup(disk?: object) {
  const f = fixture()
  cleanup.push(f.close)
  if (disk) f.write('godot-cli.json', JSON.stringify({ version: 1, devShell: 'none', disk }))
  return f
}

it('doctor reports free disk space, and no warning above disk.warnGB', async () => {
  const f = setup({ warnGB: 0.001 })
  const result = await runDoctor(f.ws.root)
  const disk = z.looseObject({ disk: z.record(z.string(), z.unknown()) }).parse(result.data).disk
  expect(disk).toMatchObject({ warnGB: 0.001, low: false })
  expect(disk['freeGB']).toBeGreaterThan(0)
  expect(disk).not.toHaveProperty('warning')
})

it('under disk.warnGB doctor warns, naming the jobs store, evidence and worktrees with sizes', async () => {
  const f = setup({ warnGB: 1_000_000 })
  f.write('.tmp/godot-cli/jobs/a/job.json', 'x'.repeat(5000))
  f.write('.tmp/evidence/b/sheet.png', 'x'.repeat(3000))
  const result = await runDoctor(f.ws.root)
  const disk = z.looseObject({ disk: z.record(z.string(), z.unknown()) }).parse(result.data).disk
  expect(disk).toMatchObject({
    low: true,
    usage: { jobs: { bytes: 5000 }, evidence: { bytes: 3000 }, worktrees: { bytes: 0 } },
  })
  expect(disk['warning']).toContain('job prune')
})

it("under disk.warnGB doctor sizes the checkout's other worktrees, and a store not yet made as empty", async () => {
  const f = setup({ warnGB: 1_000_000 })
  git(f.ws.root, ['add', '-A'])
  git(f.ws.root, ['commit', '-qm', 'profile'])
  const worktree = `${f.ws.root}-worktree`
  git(f.ws.root, ['worktree', 'add', '-q', '--detach', worktree])
  cleanup.push(() => {
    rmSync(worktree, { recursive: true, force: true })
  })
  const result = await runDoctor(f.ws.root)
  const disk = z.looseObject({ disk: z.record(z.string(), z.unknown()) }).parse(result.data).disk
  expect(disk).toMatchObject({
    usage: {
      jobs: { bytes: 0 },
      evidence: { bytes: 0 },
      worktrees: { count: 1, bytes: expect.toSatisfy((bytes: number) => bytes > 0) as unknown },
    },
  })
})

/**
 * A directory's entries, none when it does not exist.
 * @param directory - The directory.
 * @returns A directory's entries, none when it does not exist.
 */
function listed(directory: string): string[] {
  return existsSync(directory) ? readdirSync(directory) : []
}

it('scenario run, test and verify fail LOW_DISK under disk.floorGB, before starting a job', async () => {
  const f = setup({ floorGB: 1_000_000 })
  for (const [name, input] of [
    ['scenario run', { names: ['x'] }],
    ['test', {}],
    ['verify', {}],
  ] as const) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- one at a time: each ends before the next is looked at
    const result = await execute(name, input, f.ws.root)
    expect([name, result.error?.code]).toEqual([name, 'LOW_DISK'])
    expect(result.error?.message).toContain('job prune')
    expect(result.jobId).toBeNull()
  }
  const jobs = join(f.ws.state, 'jobs')
  expect(listed(jobs)).toEqual([])
})
