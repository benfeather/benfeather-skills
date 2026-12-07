import { appendFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { followLog } from '../src/log-follow.ts'
import { checkout } from './fixtures.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

/**
 * A log path in a scratch folder, not yet written.
 * @returns The log's path.
 */
function logPath(): string {
  const f = checkout('log-follow')
  cleanup.push(f.close)
  return join(f.ws.root, 'run.log')
}

it('a follow returns only what was written since its last read', () => {
  const log = logPath()
  const next = followLog(log)
  expect(next()).toBe('')
  writeFileSync(log, 'first\n')
  expect(next()).toBe('first\n')
  appendFileSync(log, 'second\n')
  expect(next()).toBe('second\n')
  expect(next()).toBe('')
})

it('a line written in two parts reaches the follow whole', () => {
  const log = logPath()
  const next = followLog(log)
  writeFileSync(log, 'noise\nSCRIPT ')
  expect(next()).not.toMatch(/^SCRIPT ERROR:/mu)
  appendFileSync(log, 'ERROR: Parse Error: broken\n')
  expect(next()).toMatch(/^SCRIPT ERROR: Parse Error/mu)
})

it('a log rewritten shorter is followed from its start', () => {
  const log = logPath()
  const next = followLog(log)
  writeFileSync(log, 'a long first run\n')
  next()
  writeFileSync(log, 'again\n')
  expect(next()).toBe('again\n')
})

it('a flooded log is read a bounded piece at a time, every byte in turn', () => {
  const log = logPath()
  const flood = `${'x'.repeat(1023)}\n`.repeat(16 * 1024)
  writeFileSync(log, `${flood}SCRIPT ERROR: late\n`)
  const next = followLog(log)
  const first = next()
  expect(first.length).toBeLessThan(flood.length)
  let rest = ''
  for (let piece = next(); piece !== ''; piece = next()) rest += piece
  expect(rest).toMatch(/^SCRIPT ERROR: late$/mu)
})
