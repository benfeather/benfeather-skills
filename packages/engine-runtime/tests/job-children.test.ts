import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { Job, jobVariable, run } from '../src/index.ts'
import { readJobChildren, signalChildren } from '../src/job-children.ts'
import { childJobMarkerVariable } from '../src/job-link.ts'
import { processRecord } from '../src/process-record.ts'
import { checkout, until } from './fixtures.ts'
import { onPlatform } from './platform.ts'

const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0)) close()
})

/**
 * A running job in a scratch checkout, finished when the test ends.
 * @returns The job.
 */
function runningJob(): Job {
  const { ws, close } = checkout()
  const job = new Job(ws, 'render', {})
  closing.push(() => {
    job.finish('passed', null)
    close()
  })
  return job
}

const linkSource = join(import.meta.dirname, '../src/job-link.ts')

it('a run in a job records its process group while it runs, and the nested job it started, with its logs', async () => {
  const job = runningJob()
  const nested = `import { publishJobLink } from ${JSON.stringify(linkSource)}
publishJobLink('inner', ['/inner/build.log', '/inner/out.png'])`
  const env = { [jobVariable]: job.directory }
  const signal = new AbortController().signal
  await run([process.execPath, '-e', nested], { cwd: job.directory, env, signal })
  expect(readJobChildren(job.directory)).toEqual([
    expect.objectContaining({ active: false, jobId: 'inner', logPaths: ['/inner/build.log'] }),
  ])
})

it('a run outside any job publishes no link, and a child with no link, or a broken one, reads without', async () => {
  const job = runningJob()
  const nested = `import { publishJobLink } from ${JSON.stringify(linkSource)}
publishJobLink('inner', [])`
  const env = { [childJobMarkerVariable]: '' }
  await run([process.execPath, '-e', nested], { cwd: job.directory, env })
  const children = join(job.directory, 'children')
  mkdirSync(children, { recursive: true })
  const child = { ...processRecord(process.pid), active: false }
  writeFileSync(join(children, '1.json'), JSON.stringify(child))
  writeFileSync(join(children, '2.json'), JSON.stringify({ ...child, pid: 2, marker: 'none' }))
  writeFileSync(join(children, '3.json'), JSON.stringify({ ...child, pid: 3, marker: 'bad' }))
  writeFileSync(join(children, 'bad'), JSON.stringify({ jobId: 7 }))
  writeFileSync(join(children, '4.json'), JSON.stringify({ ...child, pid: 4, marker: 'torn' }))
  writeFileSync(join(children, 'torn'), '{')
  writeFileSync(join(children, '5.json'), '{')
  const read = readJobChildren(job.directory)
  expect(read).toHaveLength(4)
  for (const c of read) expect(c).not.toHaveProperty('jobId')
  expect(read.find((c) => c.pid === process.pid)?.pgid).toBe(process.pid)
})

/**
 * A job running `sleep` in its own process group, its run settling once the group is signalled.
 * @param job - The job.
 * @returns What settles once the run ends.
 */
async function sleeping(job: Job) {
  const env = { [jobVariable]: job.directory }
  const settled = Promise.allSettled([run(['sleep', '30'], { cwd: job.directory, env })])
  await until(() => readJobChildren(job.directory).some((c) => c.active))
  return { settled }
}

it("SIGKILL to a job's children kills each live group and retires its record; a second finds none", async () => {
  const job = runningJob()
  const { settled } = await sleeping(job)
  expect(signalChildren(job.directory, 'SIGKILL')).toBe(1)
  await settled
  expect(readJobChildren(job.directory)).toEqual([expect.objectContaining({ active: false })])
  expect(signalChildren(job.directory, 'SIGKILL')).toBe(0)
})

it("on Windows a child's own pid is signalled, having no group", async () => {
  const job = runningJob()
  const { settled } = await sleeping(job)
  expect(await onPlatform('win32', () => signalChildren(job.directory, 'SIGTERM'))).toBe(1)
  await settled
})

it('a live child whose group is gone, or a child already dead, is not counted as signalled', () => {
  const job = runningJob()
  const children = join(job.directory, 'children')
  mkdirSync(children, { recursive: true })
  const live = { ...processRecord(process.pid), pgid: 2_147_483_646, active: true }
  writeFileSync(join(children, 'live.json'), JSON.stringify(live))
  const dead = { pid: 2_147_483_647, identity: 'absent', pgid: 2_147_483_647, active: true }
  writeFileSync(join(children, 'dead.json'), JSON.stringify(dead))
  expect(signalChildren(job.directory, 'SIGTERM')).toBe(0)
})
