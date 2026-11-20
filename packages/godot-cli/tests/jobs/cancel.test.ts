import '../../src/registry.ts'
import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  cancelJob,
  inspectJob,
  Job,
  jobChildren,
  pidNamespace,
  processIdentity,
  type Workspace,
} from 'dev-runtime'
import { afterEach, expect, it } from 'vitest'

import { execute } from '../../src/core/operations.ts'
import { defined, useFixtures } from '../support/fixtures.ts'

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

/** Whether `child` exits within a moment, as a signal it got would make it. */
async function exitsSoon(child: ChildProcess): Promise<boolean> {
  const exited = once(child, 'exit')
  const moment = Bun.sleep(300)
  return (await Promise.race([exited, moment])) !== undefined
}

/** A running engine-run job, recorded by `record`. */
function foreignJob(ws: Readonly<Workspace>, child: number): string {
  const job = new Job(ws, 'engine run', {})
  job.finish('passed', null)
  record(job.directory, elsewhere, child)
  return job.record.id
}

/**
 * Writes the job in `directory` as a run in pid namespace `namespace` recorded it, its owner gone
 * from there, owning the live process group `child`.
 */
function record(directory: string, namespace: string, child: number): void {
  const job = JSON.parse(readFileSync(join(directory, 'job.json'), 'utf8')) as object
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

it("a cancel that can't observe a job's child says so, and keeps its records for a retry that stops it", async () => {
  const f = setup()
  const godot = spawn('sleep', ['30'], { detached: true, stdio: 'ignore' })
  const pid = defined(godot.pid)
  stray.push(pid)
  const id = foreignJob(f.ws, pid)

  const blind = await execute('job cancel', { id, wait: 0 }, f.ws.root)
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
})
