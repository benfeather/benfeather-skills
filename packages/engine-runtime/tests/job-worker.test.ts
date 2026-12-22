import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it, vi } from 'vitest'

import { announceJob, Job, jobVariable, launchWorker, markerVariable } from '../src/index.ts'
import { ownEnv } from '../src/own-env.ts'
import { steppedClock } from '../src/testing.ts'
import { checkout } from './fixtures.ts'

const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0)) close()
})

// What a worker's script answers with, its marker written whole, as announceJob writes it: the wait
// looks the moment the marker is there.
const answer = `const answer = async (text) => {
  await Bun.write(marker + '.tmp', text)
  ;(await import('node:fs')).renameSync(marker + '.tmp', marker)
}`

/**
 * Starts a worker whose script is `body`, run with its request and marker paths in argv.
 * @param body - The script's body.
 * @returns The worker, its request and how it started.
 */
function launch(body: string) {
  const { ws, close } = checkout()
  closing.push(close)
  const script = join(ws.root, 'worker.ts')
  writeFileSync(script, `const [request, marker] = process.argv.slice(2)\n${answer}\n${body}\n`)
  return launchWorker({ ws, script, request: { operation: 'sheet' }, env: ownEnv() })
}

it("a worker that starts its job answers with the job's ID", async () => {
  const launched = await launch(
    `const input = JSON.parse(await Bun.file(request).text())
await answer(JSON.stringify({ version: 1, jobId: input.operation + '-1', state: 'running' }))`,
  )
  expect(launched.started?.jobId).toBe('sheet-1')
})

it('a worker announces the job it runs in its marker, as the job starts', async () => {
  const runtime = JSON.stringify(join(import.meta.dirname, '../src/index.ts'))
  const launched = await launch(
    `const { announceJob, Job } = await import(${runtime})
const root = process.cwd()
const ws = { root, gitRoot: null, commonDir: root + '/.git', mainRoot: root, isWorktree: false, state: root + '/.tmp' }
process.env.${markerVariable} = marker
const job = new Job(ws, 'sheet', {})
announceJob(job)
job.finish('passed', null)`,
  )
  expect(launched.started).toMatchObject({ jobId: expect.any(String), state: 'running' })
})

it('a process that is no worker announces nothing', () => {
  const { ws, close } = checkout()
  closing.push(close)
  vi.stubEnv(markerVariable, '')
  const job = new Job(ws, 'sheet', {})
  try {
    expect(() => {
      announceJob(job)
    }).not.toThrow()
  } finally {
    job.finish('passed', null)
    vi.unstubAllEnvs()
  }
})

it('a worker silent for ten seconds says nothing yet', async () => {
  const restore = steppedClock()
  try {
    const launching = launch('await Bun.sleep(30_000)')
    await vi.advanceTimersByTimeAsync(10_000)
    const launched = await launching
    expect(launched.started).toBeNull()
    launched.child.kill('SIGKILL')
  } finally {
    restore()
  }
})

it('a worker that exits without answering says nothing', async () => {
  const launched = await launch('process.exit(3)')
  expect(launched.started).toBeNull()
})

it('a worker whose job failed to start answers with its error', async () => {
  const launching = launch(
    `await answer(JSON.stringify({ ok: false, jobId: null, error: { code: 'LOW_MEMORY', message: 'Too little memory.', details: null } }))`,
  )
  await expect(launching).rejects.toMatchObject({ code: 'LOW_MEMORY' })
})

it('a worker started inside a job runs apart from it and holds none of its grants', async () => {
  const { ws, close } = checkout()
  closing.push(close)
  const script = join(ws.root, 'worker.ts')
  const inherited = [jobVariable, 'ENGINE_RUNTIME_ADMISSION']
  writeFileSync(
    script,
    `const [, marker] = process.argv.slice(2)
${answer}
const seen = ${JSON.stringify(inherited)}.filter((name) => process.env[name] !== undefined)
await answer(JSON.stringify({ version: 1, jobId: seen.join(',') || 'apart', state: 'running' }))\n`,
  )
  const env = { ...ownEnv(), ...Object.fromEntries(inherited.map((name) => [name, 'wrapper'])) }
  const launched = await launchWorker({ ws, script, request: {}, env })
  expect(launched.started?.jobId).toBe('apart')
})
