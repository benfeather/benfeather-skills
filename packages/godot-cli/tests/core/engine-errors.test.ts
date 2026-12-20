import type { ProcessResult } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import { assertEngine } from '../../src/core/engine-errors.ts'

/**
 * A Godot run that exited 0 having printed `output`.
 *
 * @param output - What it printed.
 * @returns The run.
 */
const exited = (output: string): ProcessResult => ({
  command: ['godot', '--headless'],
  exitCode: 0,
  output,
  timedOut: false,
  log: null,
})

it('an engine run that exits 0 still fails on an engine error or a leak it logged', () => {
  expect(() => {
    assertEngine(exited('Godot Engine v4.7\nloaded\n'), 'engine run', [])
  }).not.toThrow()
  expect(() => {
    assertEngine(exited('SCRIPT ERROR: Invalid call.\n'), 'engine run', [])
  }).toThrow(expect.objectContaining({ code: 'ENGINE_ERROR' }))
  expect(() => {
    assertEngine(exited('ObjectDB instances leaked at exit\n'), 'engine run', [])
  }).toThrow(/engine run logged an engine error or leak/u)
})
