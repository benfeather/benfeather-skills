import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it, vi } from 'vitest'

import { run } from '../src/index.ts'
import { checkout, until } from './fixtures.ts'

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
  expect(await run(['sleep', '600'], { cwd, timeoutMs: 50 })).toMatchObject({
    timedOut: true,
    signal: 'SIGTERM',
  })
  // Its time is up once it says it ignores the stop: one stopped as it starts would end by SIGTERM
  const log = join(cwd, 'stubborn.log')
  const deadline = () => (readFileSync(log, 'utf8').includes('up') ? 0 : undefined)
  expect(await run(stubborn, { cwd, log, deadline, killGraceMs: 50 })).toMatchObject({
    timedOut: true,
    signal: 'SIGKILL',
  })
})

it("takes a timed-out run's stacks before it stops it, whether or not they come", async () => {
  const cwd = folder()
  const taken = vi.fn<(pid: number) => Promise<void>>(() => Promise.resolve())
  const result = await run(['sleep', '600'], { cwd, timeoutMs: 50, beforeTimeout: taken })
  expect(result).toMatchObject({ timedOut: true, signal: 'SIGTERM' })
  expect(taken).toHaveBeenCalledWith(expect.any(Number))
  const failing = () => Promise.reject(new Error('no debugger'))
  expect(await run(['sleep', '600'], { cwd, timeoutMs: 50, beforeTimeout: failing })).toMatchObject(
    {
      signal: 'SIGTERM',
    },
  )
})

it('leaves a run that ended while its stacks were taken unsignalled', async () => {
  const cwd = folder()
  const ended = Promise.withResolvers<void>()
  const stacks = async () => {
    writeFileSync(join(cwd, 'end'), '')
    await ended.promise
  }
  const untilTold = ['sh', '-c', 'until [ -f end ]; do sleep 0.01; done']
  const result = await run(untilTold, { cwd, timeoutMs: 50, beforeTimeout: stacks })
  expect(result).toMatchObject({ timedOut: true, exitCode: 0 })
  expect(result.signal).toBeUndefined()
  // The stacks come only now, to a run that has ended
  ended.resolve()
  await Bun.sleep(0)
})

it('times a run out once, however often its deadline passes while its stacks are taken', async () => {
  let looks = 0
  const past = () => {
    looks += 1
    return Date.now() - 1000
  }
  const taken = vi.fn<(pid: number) => Promise<void>>(async () => {
    await until(() => looks > 2)
  })
  const result = await run(['sleep', '600'], {
    cwd: folder(),
    deadline: past,
    beforeTimeout: taken,
  })
  expect(result).toMatchObject({ timedOut: true, signal: 'SIGTERM' })
  expect(taken).toHaveBeenCalledTimes(1)
})

it('times a run out at its moving deadline, and not while it sets none', async () => {
  const cwd = folder()
  const past = () => Date.now() - 1
  expect(await run(['sleep', '600'], { cwd, deadline: past })).toMatchObject({ timedOut: true })
  const none = () => undefined
  expect(await run(['sleep', '0.3'], { cwd, deadline: none })).toMatchObject({ timedOut: false })
})

it('stops a run whose log shows the fail pattern', async () => {
  const cwd = folder()
  const log = join(cwd, 'run.log')
  const result = await run(['sh', '-c', 'echo FATAL: lost; sleep 600'], {
    cwd,
    log,
    failPattern: /FATAL/u,
  })
  expect(result).toMatchObject({ signal: 'SIGTERM', timedOut: false })
  const later = await run(['sh', '-c', 'echo fine; sleep 0.4; echo FATAL; sleep 600'], {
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
    await run(['sleep', '600'], { cwd, signal: stopped.signal, resultOnAbort: true }),
  ).toMatchObject({ signal: 'SIGTERM' })
  const again = new AbortController()
  setTimeout(() => {
    again.abort(new Error('caller left'))
  }, 50)
  await expect(run(['sleep', '600'], { cwd, signal: again.signal })).rejects.toThrow(/caller left/u)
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
