import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  cancelJob,
  inspectJob,
  jobChildren,
  pidNamespace,
  processIdentity,
  type Workspace,
} from '@benfeather-skills/engine-runtime'
import { afterEach, expect, vi } from 'vitest'
import { z } from 'zod'

import { Job } from '../../src/core/jobs.ts'
import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { defined, inPidNamespaces, useFixtures } from '../support/fixtures.ts'

await loadOperations()

const setup = useFixtures()
const stray: number[] = []
afterEach(() => {
  for (const pid of stray.splice(0))
    try {
      process.kill(-pid, 'SIGKILL')
    } catch {
      /* Already gone. */
    }
})

/** A pid namespace other than this process's, as an escalated sandbox's run records. */
const elsewhere = '0:1'

/**
 * Whether `child` exits within a moment, as a signal it got would make it.
 * @param child - The child.
 * @returns Whether `child` exits within a moment, as a signal it got would make it.
 */
async function exitsSoon(child: ChildProcess): Promise<boolean> {
  const exited = once(child, 'exit')
  const moment = Bun.sleep(300)
  return (await Promise.race([exited, moment])) !== undefined
}

/**
 * A running engine-run job, recorded by `record`.
 * @param ws - The checkout.
 * @param child - The child.
 * @returns A running engine-run job, recorded by `record`.
 */
function foreignJob(ws: Readonly<Workspace>, child: number): string {
  const job = new Job(ws, 'engine run', {})
  job.finish('passed', null)
  record(job.directory, elsewhere, child)
  return job.record.id
}

/**
 * Runs `cancel` on a fake clock while the unseen owner of the job in `directory` keeps beating, as
 * a live one in another pid namespace does: the cancel waits out a heartbeat's staleMs (30 s) and a
 * beat (5 s) before it gives up on an owner it can't see.
 * @param directory - The directory.
 * @param cancel - The cancel.
 * @returns The t.
 */
async function cancelWhileOwnerBeats<T>(directory: string, cancel: () => Promise<T>): Promise<T> {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] })
  try {
    const state = { settled: false }
    const cancelling = (async () => {
      try {
        return await cancel()
      } finally {
        state.settled = true
      }
    })()
    while (!state.settled) {
      const now = new Date()
      utimesSync(join(directory, 'heartbeat'), now, now)
      // oxlint-disable-next-line eslint/no-await-in-loop -- the clock steps a beat at a time
      await vi.advanceTimersByTimeAsync(1000)
      // Real I/O the cancel awaits runs on the event loop, which the fake clock doesn't turn.
      // oxlint-disable-next-line eslint/no-await-in-loop -- the clock steps a beat at a time
      await new Promise<void>((resolve) => {
        setImmediate(resolve)
      })
    }
    return await cancelling
  } finally {
    vi.useRealTimers()
  }
}

/**
 * Writes the job in `directory` as a run in pid namespace `namespace` recorded it, its owner gone
 * from there, owning the live process group `child`.
 * @param directory - The directory.
 * @param namespace - The namespace.
 * @param child - The child.
 */
function record(directory: string, namespace: string, child: number): void {
  const job = z.looseObject({}).parse(JSON.parse(readFileSync(join(directory, 'job.json'), 'utf8')))
  const owner = { pid: 2147483647, identity: 'absent', namespace }
  writeFileSync(
    join(directory, 'job.json'),
    JSON.stringify({ ...job, ...owner, state: 'running', finishedAt: null, result: null }),
  )
  mkdirSync(join(directory, 'children'), { recursive: true })
  const stored = { pid: child, pgid: child, identity: processIdentity(child), active: true }
  writeFileSync(
    join(directory, 'children', `${child}.json`),
    JSON.stringify({ ...stored, command: ['godot'], namespace }),
  )
}

inPidNamespaces(
  "a cancel that can't observe a job's child says so, and keeps its records for a retry that stops it",
  async () => {
    const f = setup()
    const godot = spawn('sleep', ['30'], { detached: true, stdio: 'ignore' })
    const pid = defined(godot.pid)
    stray.push(pid)
    const id = foreignJob(f.ws, pid)

    const blind = await cancelWhileOwnerBeats(join(f.ws.state, 'jobs', id), () =>
      execute('job cancel', { id, wait: 0 }, f.ws.root),
    )
    expect(blind.ok).toBe(true)
    expect(blind.data).toMatchObject({ state: 'running', unverified: { children: [pid] } })
    expect(inspectJob(f.ws, id).state).toBe('running')
    expect(jobChildren(f.ws, id)).toMatchObject([{ pid, active: true }])
    expect(await exitsSoon(godot)).toBe(false)

    // The retry runs where the records were written: they name its own namespace.
    record(join(f.ws.state, 'jobs', id), pidNamespace(), pid)
    const retried = await cancelJob(f.ws, id, 0)
    expect(retried.unverified).toBeUndefined()
    expect(retried.state).toBe('interrupted')
    expect(jobChildren(f.ws, id)).toMatchObject([{ pid, active: false }])
    expect(await exitsSoon(godot)).toBe(true)
  },
)
