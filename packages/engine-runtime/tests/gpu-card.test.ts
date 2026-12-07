import { expect, it } from 'vitest'

import { parseCardMemory, probeCard, probeCardSync } from '../src/gpu-card.ts'

const mib = 2 ** 20

/** A probe that traps SIGTERM and outlives any bound a test sets. */
const stubborn = ['sh', '-c', "trap '' TERM; exec sleep 3"] as const

/** The bound the probes are held to, and the time past it that proves they were killed. */
const boundMs = 50
const killedWithinMs = 2000

it("nvidia-smi's total memory reads as bytes of the first card", () => {
  expect(parseCardMemory('16376\n')).toBe(16376 * mib)
  expect(parseCardMemory('24564\n8192\n')).toBe(24564 * mib)
  expect(parseCardMemory('')).toBeUndefined()
  expect(parseCardMemory('[N/A]\n')).toBeUndefined()
})

it('a probe reads the card its command reports', async () => {
  const command = ['sh', '-c', 'echo 16376'] as const
  expect(await probeCard(command)).toEqual({ memoryBytes: 16376 * mib })
  expect(probeCardSync(command)).toEqual({ memoryBytes: 16376 * mib })
})

it('a card probe that traps SIGTERM is killed at its bound (#237)', async () => {
  const started = performance.now()
  const card = await probeCard(stubborn, boundMs)
  expect(card.memoryBytes).toBeUndefined()
  expect(performance.now() - started).toBeLessThan(killedWithinMs)
})

it('a synchronous card probe that traps SIGTERM is killed at its bound too (#237)', () => {
  const started = performance.now()
  expect(probeCardSync(stubborn, boundMs).memoryBytes).toBeUndefined()
  expect(performance.now() - started).toBeLessThan(killedWithinMs)
})

it('the probe preserves NVML mismatch evidence on standard error', async () => {
  const problem = 'Failed to initialize NVML: Driver/library version mismatch'
  const command = ['sh', '-c', `echo '${problem}' >&2; exit 1`] as const
  expect(await probeCard(command)).toEqual({ memoryBytes: undefined, driverMismatch: problem })
  expect(probeCardSync(command)).toEqual({ memoryBytes: undefined, driverMismatch: problem })
})

it('the default probe is nvidia-smi, whose absence leaves the card unread', async () => {
  for (const card of [await probeCard(), probeCardSync()])
    expect(card.memoryBytes === undefined || card.memoryBytes > 0).toBe(true)
})
