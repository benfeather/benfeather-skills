import { join } from 'node:path'

import { afterEach, expect, it, vi } from 'vitest'

import { run } from '../src/index.ts'
import { checkout } from './fixtures.ts'

const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0)) close()
})

/**
 * A scratch folder for one run.
 * @returns The folder.
 */
function folder(): string {
  const { ws, close } = checkout()
  closing.push(close)
  return ws.root
}

/** A Bun process that ignores SIGTERM and runs until killed. */
const stubborn = [
  process.execPath,
  '-e',
  "process.on('SIGTERM', () => {}); console.log('up'); setInterval(() => {}, 1000)",
]

it('stops a run at its timeout, and kills one that ignores the stop after its grace', async () => {
  const cwd = folder()
  expect(await run(['sleep', '5'], { cwd, timeoutMs: 50 })).toMatchObject({
    timedOut: true,
    signal: 'SIGTERM',
  })
  expect(await run(stubborn, { cwd, timeoutMs: 300, killGraceMs: 50 })).toMatchObject({
    timedOut: true,
    signal: 'SIGKILL',
  })
})

it("takes a timed-out run's stacks before it stops it, whether or not they come", async () => {
  const cwd = folder()
  const taken = vi.fn<(pid: number) => Promise<void>>(() => Promise.resolve())
  const result = await run(['sleep', '5'], { cwd, timeoutMs: 50, beforeTimeout: taken })
  expect(result).toMatchObject({ timedOut: true, signal: 'SIGTERM' })
  expect(taken).toHaveBeenCalledWith(expect.any(Number))
  const failing = () => Promise.reject(new Error('no debugger'))
  expect(await run(['sleep', '5'], { cwd, timeoutMs: 50, beforeTimeout: failing })).toMatchObject({
    signal: 'SIGTERM',
  })
})

it('leaves a run that ended while its stacks were taken unsignalled', async () => {
  const slow = () => Bun.sleep(400)
  const result = await run(['sleep', '0.2'], { cwd: folder(), timeoutMs: 50, beforeTimeout: slow })
  expect(result).toMatchObject({ timedOut: true, exitCode: 0 })
  expect(result.signal).toBeUndefined()
  await Bun.sleep(300)
})

it('times a run out once, however often its deadline passes while its stacks are taken', async () => {
  const taken = vi.fn<(pid: number) => Promise<void>>(() => Bun.sleep(600))
  const past = () => Date.now() - 1
  const result = await run(['sleep', '5'], { cwd: folder(), deadline: past, beforeTimeout: taken })
  expect(result).toMatchObject({ timedOut: true, signal: 'SIGTERM' })
  expect(taken).toHaveBeenCalledTimes(1)
})

it('times a run out at its moving deadline, and not while it sets none', async () => {
  const cwd = folder()
  const past = () => Date.now() - 1
  expect(await run(['sleep', '5'], { cwd, deadline: past })).toMatchObject({ timedOut: true })
  const none = () => undefined
  expect(await run(['sleep', '0.3'], { cwd, deadline: none })).toMatchObject({ timedOut: false })
})

it('stops a run whose log shows the fail pattern', async () => {
  const cwd = folder()
  const log = join(cwd, 'run.log')
  const result = await run(['sh', '-c', 'echo FATAL: lost; sleep 5'], {
    cwd,
    log,
    failPattern: /FATAL/u,
  })
  expect(result).toMatchObject({ signal: 'SIGTERM', timedOut: false })
  const later = await run(['sh', '-c', 'echo fine; sleep 0.4; echo FATAL; sleep 5'], {
    cwd,
    log,
    failPattern: /FATAL/u,
  })
  expect(later).toMatchObject({ signal: 'SIGTERM' })
  expect(await run(['true'], { cwd, failPattern: /FATAL/u })).toMatchObject({ exitCode: 0 })
})

it("stops a run once its caller aborts, giving its result when asked, else the abort's reason", async () => {
  const cwd = folder()
  const stopped = new AbortController()
  setTimeout(() => {
    stopped.abort(new Error('caller left'))
  }, 50)
  expect(
    await run(['sleep', '5'], { cwd, signal: stopped.signal, resultOnAbort: true }),
  ).toMatchObject({ signal: 'SIGTERM' })
  const again = new AbortController()
  setTimeout(() => {
    again.abort(new Error('caller left'))
  }, 50)
  await expect(run(['sleep', '5'], { cwd, signal: again.signal })).rejects.toThrow(/caller left/u)
})

it('needs a command it can start, and feeds a run its input', async () => {
  const cwd = folder()
  await expect(run([], { cwd })).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' })
  await expect(run([''], { cwd })).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' })
  await expect(run(['/nonexistent/program'], { cwd })).rejects.toMatchObject({
    code: 'PROCESS_START_FAILED',
  })
  expect((await run(['cat'], { cwd, input: 'fed\n' })).output).toBe('fed\n')
})

const gib = 2 ** 30
const roomy = {
  setting: 'engine.memoryGB',
  owner: 'test',
  processBytes: 64 * gib,
  totalBytes: 64 * gib,
  claimBytes: 64 * gib,
}

it('fails a run within its memory limit by its exit, not its memory', async () => {
  const result = await run(['sh', '-c', 'exit 3'], { cwd: folder(), memory: roomy })
  expect(result).toMatchObject({ exitCode: 3 })
})

it('kills what is left of a run past its memory limit once the grace has passed', async () => {
  const tight = { ...roomy, processBytes: 1, totalBytes: 1 }
  await expect(
    run(stubborn, { cwd: folder(), memory: tight, killGraceMs: 20 }),
  ).rejects.toMatchObject({ code: 'MEMORY_LIMIT' })
  await Bun.sleep(100)
})
