import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { atomicJson, ToolError, alive, requireSuccess, run, waitForLog } from 'dev-runtime'
import { afterEach, expect, it } from 'vitest'

import { lease } from '../../src/core/locks.ts'
import { fixture, poll } from '../support/fixtures.ts'

const fixtures: ReturnType<typeof fixture>[] = []
afterEach(() => {
  for (const f of fixtures.splice(0)) f.close()
})
function setup() {
  const f = fixture()
  fixtures.push(f)
  return f
}

/** Whether the process has exited: gone, or a briefly unreaped zombie, which cannot execute code. */
function exited(pid: number): boolean {
  if (!alive(pid)) return true
  try {
    return readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1]?.startsWith('Z') === true
  } catch {
    return true
  }
}

/** The pid a child wrote to `file`, or 0 before it made the file or wrote into it. */
function writtenPid(file: string): number {
  return existsSync(file) ? Number(readFileSync(file, 'utf8')) : 0
}

function failFirst(value: number): void {
  if (value === 1) throw new Error('fixture')
}

it('leases reject concurrent ownership and release cleanly', async () => {
  const f = setup()
  const directory = join(f.ws.state, 'locks/editor')
  const release = await lease(directory, 'first')
  await expect(lease(directory, 'second')).rejects.toThrow('first')
  release()
  const next = await lease(directory, 'second')
  next()
  expect(existsSync(directory)).toBe(false)
})
it('stale leases are recovered using owner process identity', async () => {
  const f = setup()
  const directory = join(f.ws.state, 'locks/editor')
  mkdirSync(directory, { recursive: true })
  atomicJson(join(directory, 'owner.json'), {
    pid: process.pid,
    identity: 'wrong-start-time',
    token: 'old',
    command: 'dead',
  })
  const release = await lease(directory, 'new')
  expect(
    (JSON.parse(readFileSync(join(directory, 'owner.json'), 'utf8')) as { command: string })
      .command,
  ).toBe('new')
  release()
})
it('waiting leases respect cancellation', async () => {
  const f = setup()
  const directory = join(f.ws.state, 'locks/editor')
  const release = await lease(directory, 'first')
  const controller = new AbortController()
  const waiting = lease(directory, 'second', controller.signal, 2000)
  setTimeout(() => {
    controller.abort()
  }, 60)
  await expect(waiting).rejects.toThrow('The operation was aborted')
  release()
})
it('subprocess arguments remain literal without shell interpolation', async () => {
  const f = setup(),
    value = '$(touch forbidden) `echo hidden` spaces'
  const result = await run([process.execPath, '-e', 'console.log(process.argv[1])', value], {
    cwd: f.ws.root,
  })
  expect(result.exitCode).toBe(0)
  expect(result.output.trim()).toBe(value)
  expect(existsSync(join(f.ws.root, 'forbidden'))).toBe(false)
})
it('timeouts terminate subprocesses and report a distinct condition', async () => {
  const f = setup()
  const result = await run([process.execPath, '-e', 'setInterval(()=>{},1000)'], {
    cwd: f.ws.root,
    timeoutMs: 100,
  })
  expect(result.timedOut).toBe(true)
  expect(result.exitCode).not.toBe(0)
})
it('a timeout runs its hook on the still-running process before signalling it', async () => {
  const f = setup()
  let seen: { pid: number; alive: boolean } | undefined
  const result = await run([process.execPath, '-e', 'setInterval(()=>{},1000)'], {
    cwd: f.ws.root,
    timeoutMs: 100,
    beforeTimeout: async (pid) => {
      await Bun.sleep(200)
      seen = { pid, alive: alive(pid) }
    },
  })
  expect(result.timedOut).toBe(true)
  expect(seen?.alive).toBe(true)
})
it('cancellation stops owned grandchildren', async () => {
  const f = setup(),
    file = join(f.ws.root, 'child.pid')
  const controller = new AbortController()
  const task = run(
    [
      process.execPath,
      '-e',
      'const p=Bun.spawn(["sleep","60"]);await Bun.write(process.argv[1],String(p.pid));await p.exited',
      file,
    ],
    { cwd: f.ws.root, signal: controller.signal },
  )
  await poll(() => writtenPid(file) > 0)
  const pid = writtenPid(file)
  controller.abort()
  await expect(task).rejects.toThrow('The operation was aborted')
  await poll(() => exited(pid))
  expect(exited(pid)).toBe(true)
})
it('compile failures stop a process before its normal timeout', async () => {
  // Far above the work, so a loaded host only slows the run; only the pattern can end it sooner.
  const f = setup(),
    started = Date.now(),
    timeoutMs = 60_000
  const result = await run(
    [
      process.execPath,
      '-e',
      'console.error("SCRIPT ERROR: Parse Error: broken");setInterval(()=>{},1000)',
    ],
    {
      cwd: f.ws.root,
      log: join(f.ws.root, 'run.log'),
      failPattern: /SCRIPT ERROR: Parse Error/u,
      timeoutMs,
    },
  )
  expect(Date.now() - started).toBeLessThan(timeoutMs)
  expect(result.timedOut).toBe(false)
  expect(result.exitCode).not.toBe(0)
})
it('log waits account for replacement/truncation and process exit', async () => {
  const f = setup(),
    log = join(f.ws.root, 'run.log')
  writeFileSync(log, 'old\nold\nold\n')
  const task = waitForLog(log, /ready/u, { after: 3, timeoutMs: 1000 })
  setTimeout(() => {
    writeFileSync(log, 'ready\n')
  }, 40)
  expect(await task).toBe('ready')
  await expect(waitForLog(log, /missing/u, { ended: () => true })).rejects.toThrow('ended')
})

it('a log wait still matches a line its process wrote just before it ended', async () => {
  const f = setup(),
    log = join(f.ws.root, 'run.log')
  writeFileSync(log, 'starting\n')
  const lastWords = () => {
    writeFileSync(log, 'starting\nready\n')
    return true
  }
  expect(await waitForLog(log, /ready/u, { ended: lastWords })).toBe('ready')
})

it('static stdin preserves literal bytes without a shell or shared file', async () => {
  const result = await run(['cat'], { cwd: process.cwd(), input: '`literal` $(data)\nsecond line' })
  expect(result.exitCode).toBe(0)
  expect(result.output).toBe('`literal` $(data)\nsecond line')
})

it('bounded worker pools preserve order and settle active workers before failure returns', async () => {
  const { concurrentMap } = await import('dev-runtime')
  let active = 0,
    maximum = 0
  const values = await concurrentMap([1, 2, 3, 4], 2, async (value) => {
    active++
    maximum = Math.max(maximum, active)
    await Bun.sleep(5)
    active--
    return value * 2
  })
  expect(values).toEqual([2, 4, 6, 8])
  expect(maximum).toBe(2)
  await expect(
    concurrentMap([1, 2], 2, async (value) => {
      failFirst(value)
      active++
      await Bun.sleep(20)
      active--
      return value
    }),
  ).rejects.toThrow('fixture')
  expect(active).toBe(0)
})

it('a failed command is reported with its arguments cut short, not every file it was given', () => {
  const files = Array.from({ length: 2000 }, (_, i) => `docs/page_${i}.md`)
  const command = ['oxfmt', '--check', ...files]
  let error: unknown
  try {
    requireSuccess({ command, exitCode: 1, output: 'docs/page_7.md', timedOut: false, log: null })
  } catch (caught) {
    error = caught
  }
  expect(error).toBeInstanceOf(ToolError)
  const details = (error as ToolError).details as { command: string[]; output: string }
  expect(details.command).toEqual([
    'oxfmt',
    '--check',
    'docs/page_0.md',
    'docs/page_1.md',
    '… 1994 more arguments',
    ...files.slice(-4),
  ])
  expect(details.output).toBe('docs/page_7.md')
})
