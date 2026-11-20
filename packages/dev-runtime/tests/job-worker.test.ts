import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { jobVariable, launchWorker } from '../src/index.ts'
import { checkout } from './fixtures.ts'

const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0)) close()
})

/** Starts a worker whose script is `body`, run with its request and marker paths in argv. */
function launch(body: string) {
  const { ws, close } = checkout()
  closing.push(close)
  const script = join(ws.root, 'worker.ts')
  writeFileSync(script, `const [request, marker] = process.argv.slice(2)\n${body}\n`)
  return launchWorker({ ws, script, request: { operation: 'sheet' }, env: process.env })
}

it("a worker that starts its job answers with the job's ID", async () => {
  const launched = await launch(
    `const input = JSON.parse(await Bun.file(request).text())
await Bun.write(marker, JSON.stringify({ version: 1, jobId: input.operation + '-1', state: 'running' }))`,
  )
  expect(launched.started?.jobId).toBe('sheet-1')
})

it('a worker that exits without answering says nothing', async () => {
  const launched = await launch('process.exit(3)')
  expect(launched.started).toBeNull()
})

it('a worker whose job failed to start answers with its error', async () => {
  const launching = launch(
    `await Bun.write(marker, JSON.stringify({ ok: false, jobId: null, error: { code: 'LOW_MEMORY', message: 'Too little memory.', details: null } }))`,
  )
  await expect(launching).rejects.toMatchObject({ code: 'LOW_MEMORY' })
})

it('a worker started inside a job runs apart from it, so it outlives that job', async () => {
  const { ws, close } = checkout()
  closing.push(close)
  const script = join(ws.root, 'worker.ts')
  writeFileSync(
    script,
    `const [, marker] = process.argv.slice(2)
await Bun.write(marker, JSON.stringify({ version: 1, jobId: process.env.${jobVariable} ?? 'apart', state: 'running' }))\n`,
  )
  const env = { ...process.env, [jobVariable]: join(ws.state, 'jobs', 'wrapper') }
  const launched = await launchWorker({ ws, script, request: {}, env })
  expect(launched.started?.jobId).toBe('apart')
})
