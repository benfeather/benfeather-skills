// The numbers private X displays are claimed by, in a folder of the test's own.
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { displayNumbers } from '../../src/engine/x-display.ts'
import { scratch } from '../support/fixtures.ts'

const cleanup: string[] = []
afterEach(() => {
  for (const folder of cleanup.splice(0)) {
    chmodSync(folder, 0o755)
    rmSync(folder, { recursive: true, force: true })
  }
})

/**
 * The display numbers of a new folder, which stands for /tmp.
 * @returns The folder, its sockets' folder and its numbers.
 */
function machine() {
  mkdirSync(scratch, { recursive: true })
  const tmp = mkdtempSync(join(scratch, 'x11-'))
  cleanup.push(tmp)
  const sockets = join(tmp, '.X11-unix')
  return { tmp, sockets, numbers: displayNumbers(sockets) }
}

it('claims a number nobody has, and takes it again once it is released', () => {
  const { sockets, numbers } = machine()
  const first = numbers.claim()
  const second = numbers.claim()
  expect(second).not.toBe(first)
  writeFileSync(join(sockets, `X${first}`), '')
  numbers.release(first)
  expect(numbers.claim()).toBe(first)
})

it('passes over a display whose server took no lock, as Xvfb -displayfd takes none', () => {
  const { sockets, numbers } = machine()
  const free = numbers.claim()
  numbers.release(free)
  writeFileSync(join(sockets, `X${free}`), '')
  expect(numbers.claim()).not.toBe(free)
})

it("a claim's lock names its server as X's other servers read it, until it is released", () => {
  const { tmp, numbers } = machine()
  const number = numbers.claim()
  numbers.hold(number, 4321)
  const lock = join(tmp, `.X${number}-lock`)
  // X servers read 11 bytes: the pid in ten columns, then a newline
  expect(readFileSync(lock, 'utf8')).toBe('      4321\n')
  expect(numbers.holds(number, 4321)).toBe(true)
  expect(numbers.holds(number, 1234)).toBe(false)
  numbers.release(number)
  expect(numbers.holds(number, 4321)).toBe(false)
  expect(existsSync(lock)).toBe(false)
})

it('fails where no lock can be made, rather than look for a number for ever', () => {
  const { tmp, sockets, numbers } = machine()
  mkdirSync(sockets)
  chmodSync(tmp, 0o555)
  expect(() => numbers.claim()).toThrow('EACCES')
})
