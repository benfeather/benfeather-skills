import { expect, it } from 'vitest'

import { parseStat } from '../src/process-identity.ts'

/** A /proc/<pid>/stat line for a process named `comm`, in state `state`, started at tick `start`. */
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

it('reads nothing from a line with no command name', () => {
  expect(parseStat('')).toBeUndefined()
})
