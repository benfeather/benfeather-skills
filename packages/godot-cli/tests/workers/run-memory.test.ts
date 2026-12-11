// A scenario run's memory: a mixed play's drawn host and headless clients measured apart.
import { afterEach, expect, it } from 'vitest'

import { copyCommand } from '../../src/scenario/copies.ts'
import { mixedPeaks, runMemory } from '../../src/workers/run-memory.ts'
import { defined } from '../support/fixtures.ts'
import { removeWork, work } from '../support/scenario-work.ts'

afterEach(() => {
  removeWork()
})

it('a mixed play measures its drawn host and its headless clients apart, past any other process (#235)', () => {
  const drawn = { ...work('', {}), render: 'gpu' as const, headlessClients: true as const }
  const peaks = [
    { command: copyCommand(drawn, 'godot'), peakBytes: 5 },
    { command: copyCommand(drawn, 'godot', 'client'), peakBytes: 2 },
    { command: ['sh', '-c', 'true'], peakBytes: 9 },
  ]
  expect(mixedPeaks(drawn, peaks)).toEqual({ drawn: 5, headless: 2 })
  // A run whose copies all draw one way has one peak, the most any process held.
  expect(mixedPeaks({ render: drawn.render }, peaks)).toBeUndefined()
  // The run's memory names the headless clients' peak beside the host's.
  const gb = 2 ** 30
  const big = peaks.map(({ command, peakBytes }) => ({ command, peakBytes: peakBytes * gb }))
  const usage = {
    peakMemoryBytes: 16 * gb,
    peakProcessBytes: 9 * gb,
    processPeaks: big,
    gpuSeen: false,
  }
  const ended = { command: [], exitCode: 0, output: '', log: null, timedOut: false, usage }
  const memory = runMemory(drawn, ended, gb)
  expect(memory?.headlessPeakGB).toBeLessThan(defined(memory).peakGB)
})
