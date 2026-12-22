import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { appendFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { waitLimitMs } from '@benfeather-skills/vitest-setup/waits'
import { afterEach, expect, it } from 'vitest'

import {
  fullOutput,
  requireSuccess,
  shortCommand,
  stopGroup,
  waitForLog,
  type ProcessResult,
} from '../src/index.ts'
import { checkout } from './fixtures.ts'
import { onPlatform } from './platform.ts'

const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0)) close()
})

/**
 * A scratch folder for one test.
 * @returns The folder.
 */
function folder(): string {
  const { ws, close } = checkout()
  closing.push(close)
  return ws.root
}

const result = (fields: Partial<ProcessResult> = {}): ProcessResult => ({
  command: ['godot', '--headless'],
  exitCode: 0,
  output: '\u001B[31mtail\u001B[0m',
  timedOut: false,
  log: null,
  ...fields,
})

it("reads a run's whole output from its log, else its captured tail, colours stripped", () => {
  const log = join(folder(), 'run.log')
  writeFileSync(log, '\u001B[32mwhole\u001B[0m log')
  expect(fullOutput(result({ log }))).toBe('whole log')
  expect(fullOutput(result())).toBe('tail')
  expect(fullOutput(result({ log: '' }))).toBe('tail')
  expect(fullOutput(result({ log: join(folder(), 'removed.log') }))).toBe('tail')
})

it('shortens a long command line to its ends, and keeps a short one whole', () => {
  const long = Array.from({ length: 40 }, (_, i) => `arg${String(i)}`)
  const short = shortCommand(long)
  expect(short.length).toBeLessThan(long.length)
  expect(short[0]).toBe('arg0')
  expect(short.at(-1)).toBe('arg39')
  expect(short.join(' ')).toMatch(/… \d+ more arguments/u)
  expect(shortCommand(['godot', '--headless'])).toEqual(['godot', '--headless'])
})

it('passes a run that succeeded, and fails one that exited non-zero or timed out', () => {
  const ok = result()
  expect(requireSuccess(ok)).toBe(ok)
  expect(() => requireSuccess(result({ exitCode: 2 }))).toThrow(/godot exited 2/u)
  expect(() => requireSuccess(result({ timedOut: true }))).toThrow(/godot timed out/u)
})

it('waits for a line of a log as it grows, from a given line on', async () => {
  const log = join(folder(), 'server.log')
  setTimeout(() => {
    writeFileSync(log, 'starting\nready on 1\n')
  }, 50)
  expect(await waitForLog(log, /ready/u, { timeoutMs: waitLimitMs })).toBe('ready on 1')
  setTimeout(() => {
    appendFileSync(log, 'ready on 2\n')
  }, 150)
  expect(await waitForLog(log, /ready/u, { after: 2, timeoutMs: waitLimitMs })).toBe('ready on 2')
})

it('reads a log rewritten shorter, or shorter than the line it starts from, from its start', async () => {
  const log = join(folder(), 'server.log')
  writeFileSync(log, 'one\n')
  expect(await waitForLog(log, /one/u, { after: 5 })).toBe('one')
  writeFileSync(log, 'starting\nstill starting\n')
  setTimeout(() => {
    writeFileSync(log, 'ready\n')
  }, 150)
  expect(await waitForLog(log, /ready/u, { after: 1, timeoutMs: waitLimitMs })).toBe('ready')
})

it('gives up on a log once its writer ends, at its deadline, or when aborted', async () => {
  const log = join(folder(), 'server.log')
  await expect(waitForLog(log, /ready/u, { ended: () => true })).rejects.toMatchObject({
    code: 'PROCESS_ENDED',
  })
  await expect(waitForLog(log, /ready/u, { timeoutMs: 0 })).rejects.toMatchObject({
    code: 'WAIT_TIMEOUT',
    retryable: true,
  })
  await expect(waitForLog(log, /ready/u, { signal: AbortSignal.abort() })).rejects.toThrow(
    /abort/iu,
  )
  const unbounded = waitForLog(log, /ready/u)
  setTimeout(() => {
    writeFileSync(log, 'ready\n')
  }, 50)
  expect(await unbounded).toBe('ready')
})

it("signals a run's group, the process alone on Windows, and nothing once it is gone", async () => {
  const group = spawn('sleep', ['5'], { detached: true })
  const ended = once(group, 'exit')
  stopGroup(group)
  expect(await ended).toEqual([null, 'SIGTERM'])
  const alone = spawn('sleep', ['5'])
  const killed = once(alone, 'exit')
  await onPlatform('win32', () => {
    stopGroup(alone, 'SIGKILL')
  })
  expect(await killed).toEqual([null, 'SIGKILL'])
  stopGroup(group)
  const failed = spawn('/nonexistent/program')
  failed.once('error', () => undefined)
  stopGroup(failed)
})
