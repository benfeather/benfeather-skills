import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { freshLoad } from '@benfeather-skills/vitest-setup/fresh-load'
import { expect, it, onTestFinished, vi } from 'vitest'

import { alive, parseStat, processIdentity } from '../src/process-identity.ts'
import { onPlatform } from './platform.ts'

/**
 * A /proc/<pid>/stat line for a process named `comm`, in state `state`, started at tick `start`.
 * @param comm - The command name.
 * @param state - The state.
 * @param start - The start time.
 * @returns The line.
 */
function statLine(comm: string, state: string, start: string): string {
  // Fields 4 to 21 (ppid to itrealvalue), then 22, the start time, then a few of the rest.
  const between = ['1', '2', '2', '0', '-1', ...Array.from({ length: 13 }, () => '0')]
  return `42 (${comm}) ${state} ${between.join(' ')} ${start} 0 0\n`
}

it("reads a process's state and start time", () => {
  expect(parseStat(statLine('godot', 'S', '9001'))).toEqual({ state: 'S', startTime: '9001' })
})

it('reads past a command name that itself holds `) `', () => {
  expect(parseStat(statLine('a) Z 1 (b) c', 'S', '9001'))).toEqual({
    state: 'S',
    startTime: '9001',
  })
})

it('reads nothing from a line with no command name, or one cut short of its start time', () => {
  expect(parseStat('')).toBeUndefined()
  expect(parseStat('42 (bun) S 1 42')).toBeUndefined()
})

/**
 * An empty /proc, removed once the test ends.
 * @returns The proc folder.
 */
function emptyProc(): string {
  const proc = mkdtempSync(join(tmpdir(), 'proc-'))
  onTestFinished(() => {
    rmSync(proc, { recursive: true, force: true })
  })
  return proc
}

/**
 * A /proc whose stat for this process says `state`, started at tick 4242.
 * @param state - The process's state.
 * @returns The proc folder.
 */
function procWith(state: string): string {
  const proc = emptyProc()
  mkdirSync(join(proc, String(process.pid)))
  writeFileSync(join(proc, String(process.pid), 'stat'), statLine('bun', state, '4242'))
  return proc
}

it('on Linux a zombie is not alive, and a live process is the one its start time names', async () => {
  const zombie = procWith('Z')
  expect(await onPlatform('linux', () => alive(process.pid, undefined, zombie))).toBe(false)
  const running = procWith('S')
  expect(processIdentity(process.pid, running)).toBe('4242')
  expect(await onPlatform('linux', () => alive(process.pid, '4242', running))).toBe(true)
  expect(await onPlatform('linux', () => alive(process.pid, '4243', running))).toBe(false)
})

it('on Linux a process its parent is reaping is not alive', async () => {
  const reaped = procWith('X')
  expect(await onPlatform('linux', () => alive(process.pid, undefined, reaped))).toBe(false)
})

it('a live process whose stat this one may not read is alive, by the identity it recorded', async () => {
  const hidden = emptyProc()
  const identity = processIdentity(process.pid, hidden)
  expect(await onPlatform('linux', () => alive(process.pid, undefined, hidden))).toBe(true)
  expect(await onPlatform('linux', () => alive(process.pid, identity, hidden))).toBe(true)
})

/** Starts a process whose stat in the /proc `$1` is a pipe: opening it to read ends and reaps it. */
const diesWhenRead = `
sleep 60 >/dev/null &
mkdir "$1/$!" && mkfifo "$1/$!/stat" && echo "$!"
exec 3>"$1/$!/stat"
kill -9 "$!"
wait "$!"
exec 3>&-
`

/**
 * A process that lives until its stat is read, and is dead and reaped before that read returns.
 * @returns Its pid, the /proc its stat is in, and the stat's path.
 */
async function dyingProcess(): Promise<{ pid: number; proc: string; stat: string }> {
  const proc = emptyProc()
  const parent = spawn('sh', ['-c', diesWhenRead, 'sh', proc], {
    detached: true,
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  onTestFinished(() => {
    if (parent.pid === undefined) return
    try {
      process.kill(-parent.pid, 'SIGKILL')
    } catch {
      // The group ended by itself, as it does once the stat is read.
    }
  })
  const [line]: unknown[] = await once(parent.stdout, 'data')
  const pid = Number(String(line))
  return { pid, proc, stat: join(proc, String(pid), 'stat') }
}

it('on Linux a process reaped while it is looked at is not alive', async () => {
  const { pid, proc } = await dyingProcess()
  expect(await onPlatform('linux', () => alive(pid, undefined, proc))).toBe(false)
})

it('on macOS a process reaped while it is looked at is not alive', async () => {
  const { pid, stat } = await dyingProcess()
  const { alive: runs } = await freshLoad(() => {
    // A process that has gone has no facts, so nothing says it is a zombie
    vi.doMock('../src/mac-processes.ts', () => ({
      macZombie: () => readFileSync(stat, 'utf8') === 'zombie',
    }))
    return import('../src/process-identity.ts')
  })
  vi.doUnmock('../src/mac-processes.ts')
  expect(await onPlatform('darwin', () => runs(pid, undefined, '/nonexistent'))).toBe(false)
})
