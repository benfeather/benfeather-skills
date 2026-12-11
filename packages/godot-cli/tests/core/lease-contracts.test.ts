import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { listJobs, alive, ownEnv } from '@benfeather-skills/engine-runtime'
import { expect, it, vi } from 'vitest'
import { z } from 'zod'

import { Job } from '../../src/core/jobs.ts'
import { lease } from '../../src/core/locks.ts'
import { define, execute, operations } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { cliPath, useFixtures, defined } from '../support/fixtures.ts'

await loadOperations()

const setup = useFixtures()

it('an exclusive operation waits for a held lease as long as it says, naming the holder', async () => {
  define({
    name: 'fixture waiter',
    description: 'Lease fixture.',
    schema: z.object({ wait: z.number().default(0) }).strict(),
    exclusive: true,
    leaseWaitMs: (input) => input.wait * 1000,
    handler: () => 'done',
  })
  const f = setup()
  const release = await lease(join(f.ws.state, 'locks/workspace'), 'scenario run')
  try {
    const busy = await execute('fixture waiter', {}, f.ws.root)
    expect(busy.error).toMatchObject({ code: 'RESOURCE_BUSY' })
    expect(defined(busy.error).message).toContain('scenario run (pid ')
    const said: string[] = []
    const error = vi.spyOn(console, 'error').mockImplementation((line: string) => {
      said.push(line)
    })
    try {
      const waiting = execute('fixture waiter', { wait: 10 }, f.ws.root)
      await Bun.sleep(300)
      release()
      expect((await waiting).data).toBe('done')
    } finally {
      error.mockRestore()
    }
    expect(said.join('\n')).toContain('fixture waiter: waiting up to')
    expect(said.join('\n')).toContain('which scenario run (pid ')
  } finally {
    release()
  }
})
it("a commit's gate that can't get the lease names the holder's job and says no commit happened", async () => {
  const f = setup()
  // A scenario job running in this process holds the lease, as a detached job worker does. The
  // wait passes 5 s, the least that is announced.
  const job = new Job(f.ws, 'scenario run', {})
  const release = await lease(join(f.ws.state, 'locks/workspace'), 'scenario run')
  try {
    const proc = Bun.spawn(['bun', cliPath, '--quiet', 'verify', '--no-godot', '--wait', '6'], {
      cwd: f.ws.root,
      env: { ...ownEnv(), GIT_INDEX_FILE: join(f.ws.root, '.git/index.lock') },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const [out, err] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
    ])
    expect(await proc.exited).toBe(1)
    expect(err).toContain(`git commit's gate (verify): waiting up to 6 s more`)
    expect(err).toContain(`job ${job.record.id}`)
    expect(out).toContain('RESOURCE_BUSY')
    expect(out).toContain(`godot-cli job wait ${job.record.id}`)
    expect(out.trim().split('\n').at(-1)).toBe('The commit did not happen.')
  } finally {
    release()
    job.finish('passed', {})
  }
})
it('scenario run, format and the gate wait long for the lease, other exclusive operations 90 s', () => {
  expect(defined(operations.get('scenario run')).leaseWaitMs({ names: ['x'] })).toBe(1_800_000)
  expect(defined(operations.get('scenario run')).leaseWaitMs({ names: ['x'], wait: 5 })).toBe(5000)
  expect(defined(operations.get('verify')).leaseWaitMs({})).toBe(600_000)
  // format waits out a scenario run holding the checkout, as merge's wait does.
  expect(defined(operations.get('format')).leaseWaitMs({})).toBe(1_800_000)
  expect(defined(operations.get('format')).leaseWaitMs({ wait: 5 })).toBe(5000)
  expect(defined(operations.get('format')).description).toContain('1800 s by default')
  expect(defined(operations.get('format')).description).toMatch(/RESOURCE_BUSY/u)
  expect(defined(operations.get('assets move')).leaseWaitMs({ from: 'a', to: 'b' })).toBe(90_000)
})
it("a commit's gate stops, cancelling its job, when the commit that ran it dies", async () => {
  const f = setup()
  const release = await lease(join(f.ws.state, 'locks/workspace'), 'scenario run')
  const pidFile = join(f.ws.root, 'gate.pid')
  // The shell stands in for git: the hook's exec chain leaves the gate its child. The gate queues
  // behind the held lease, so it is still running when its commit dies.
  const commit = Bun.spawn(
    ['sh', '-c', `bun '${cliPath}' --quiet verify --no-godot --wait 60 & echo $! > gate.pid; wait`],
    {
      cwd: f.ws.root,
      env: { ...ownEnv(), GIT_INDEX_FILE: join(f.ws.root, '.git/index') },
      stdout: 'ignore',
      stderr: 'ignore',
    },
  )
  const gateJob = () => listJobs(f.ws).find((job) => job.operation === 'verify')
  let gate = 0
  try {
    await until(() => gateJob()?.state === 'queued')
    gate = Number(readFileSync(pidFile, 'utf8'))
    commit.kill('SIGKILL')
    await until(() => !alive(gate), 5000)
    expect(gateJob()?.state).toBe('cancelled')
  } finally {
    killIfAlive(gate)
    release()
  }
})

/**
 * Kills the process unless it is unset or gone.
 * @param pid - The process ID.
 */
function killIfAlive(pid: number): void {
  if (pid > 0 && alive(pid)) process.kill(pid, 'SIGKILL')
}

/**
 * Resolves once `done` holds, polling; rejects after `timeoutMs`.
 * @param done - Whether it is done.
 * @param timeoutMs - The timeout ms.
 */
async function until(done: () => boolean, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!done()) {
    if (Date.now() > deadline) throw new Error(`Not done within ${timeoutMs} ms.`)
    // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
    await Bun.sleep(50)
  }
}
