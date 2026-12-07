import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { expect, it, onTestFinished } from 'vitest'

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
 * A /proc whose stat for this process says `state`, started at tick 4242.
 * @param state - The process's state.
 * @returns The proc folder.
 */
function procWith(state: string): string {
  const proc = mkdtempSync(join(tmpdir(), 'proc-'))
  onTestFinished(() => {
    rmSync(proc, { recursive: true, force: true })
  })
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
