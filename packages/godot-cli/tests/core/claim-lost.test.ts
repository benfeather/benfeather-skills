// A checkout lease on a stepped clock: lost when its heartbeat can't be kept, and a take-back that
// outwaits a backstop of minutes.
import { chmodSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { claim } from '../../src/core/claim.ts'
import { lease } from '../../src/core/locks.ts'
import { fixture } from '../support/fixtures.ts'

const cleanup: (() => void)[] = []
beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  for (const close of cleanup.splice(0).toReversed()) close()
})

/**
 * The checkout lease folder of a fresh fixture, removed after the test.
 *
 * @returns The folder.
 */
function leaseFolder(): string {
  const f = fixture()
  cleanup.push(f.close)
  return join(f.ws.state, 'locks/workspace')
}

it('a lease whose heartbeat fails for as long as a holder is judged dead is lost, saying so', async () => {
  const directory = leaseFolder()
  const held = await claim(directory, 'scenario run')
  const owner = join(directory, 'owner.json')
  chmodSync(owner, 0o000)
  try {
    // Ten minutes: long past the age at which a holder's unbeaten record reads as dead.
    vi.advanceTimersByTime(10 * 60_000)
  } finally {
    chmodSync(owner, 0o644)
  }
  expect(held.lost.reason).toMatchObject({
    code: 'LEASE_LOST',
    message: expect.stringMatching(
      /scenario run lost .*its heartbeat could not be kept/u,
    ) as unknown,
  })
  held.release()
})

it('a take-back that outwaits a backstop of minutes names it in minutes', async () => {
  const directory = leaseFolder()
  const drawn = await claim(directory, 'scenario run')
  drawn.setDown()
  const holder = await lease(directory, 'verify')
  const said = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    const back = drawn.takeBack({ waitMs: 120_000 })
    const outcome = Promise.allSettled([back])
    await vi.advanceTimersByTimeAsync(121_000)
    const [settled] = await outcome
    expect(settled).toMatchObject({
      status: 'rejected',
      reason: {
        message: expect.stringMatching(/could not take its checkout lease back within 2 min/u),
      },
    })
  } finally {
    said.mockRestore()
    holder()
  }
})
