// How much memory a run claims by how it draws: a drawn copy its whole limit, a learned peak its
// headroom, a headless copy the default, and none more than its limit.
import { ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, beforeEach, expect, it } from 'vitest'

import type { ClaimBasis } from '../../src/core/engine-limits.ts'
import { recentPeaks, recordPlayTime } from '../../src/scenario/play-times.ts'
import { scenarioClaims } from '../../src/workers/scenario-engines.ts'
import { claimOf } from '../support/claim-of.ts'
import { fixture } from '../support/fixtures.ts'

const fixtures: ReturnType<typeof fixture>[] = []
beforeEach(() => {
  // Room for a 4-copy scenario at the default cap on any machine.
  ownEnv()['ENGINE_RUNTIME_MEMORY_BUDGET_GB'] = '64'
})
afterEach(() => {
  delete ownEnv()['ENGINE_RUNTIME_MEMORY_BUDGET_GB']
  for (const f of fixtures.splice(0)) f.close()
})

it('a drawn run claims its whole limit, a learned peak its headroom, and neither more than the limit', () => {
  const f = fixture({ 'godot-cli.json': JSON.stringify({ version: 1, engine: { memoryGB: 8 } }) })
  fixtures.push(f)
  const drawn = claimOf(f.ws, 2, { claim: 'drawn' })
  expect(drawn.claimBytes).toBe(drawn.totalBytes)
  const headless = claimOf(f.ws, 2)
  const learned = claimOf(f.ws, 2, { claim: { peakGB: 4 } })
  expect(learned.claimBytes).toBeGreaterThan(4 * 2 * 2 ** 30)
  expect(learned.claimBytes).toBeLessThan(learned.totalBytes)
  expect(headless.claimBytes).toBeLessThan(learned.claimBytes)
  const runaway = claimOf(f.ws, 2, { claim: { peakGB: 9 } })
  expect(runaway.claimBytes).toBe(runaway.totalBytes)
})

it("a headlessClients run claims each copy by how it draws: frame_siege's drawn host and three headless clients", async () => {
  const f = fixture({ 'godot-cli.json': JSON.stringify({ version: 1, engine: { memoryGB: 8 } }) })
  fixtures.push(f)
  const siege = {
    recipe: { alone: false, early: 2 },
    render: 'gpu' as const,
    headlessClients: true as const,
  }
  // A mixed run claims what its host would alone, drawn its way, and its clients would, headless.
  const claimed = (claim: readonly ClaimBasis[]) => claimOf(f.ws, 4, { claim }).claimBytes
  const apart = (host: ClaimBasis, client: ClaimBasis) =>
    claimOf(f.ws, 1, { claim: host }).claimBytes + claimOf(f.ws, 3, { claim: client }).claimBytes
  // No plays: the host its whole limit, each client the headless default.
  expect(scenarioClaims(siege)).toEqual(['drawn', 'headless', 'headless', 'headless'])
  expect(claimed(scenarioClaims(siege))).toBe(apart('drawn', 'headless'))
  // Plays drawn and headless: the host claims the drawn peak, each client the headless one.
  const at = new Date().toISOString()
  const play = { name: 'frame_siege', seconds: 20, ok: true, at }
  await recordPlayTime(f.ws, { ...play, render: 'gpu', peakGB: 3.6 })
  await recordPlayTime(f.ws, { ...play, render: 'headless', peakGB: 1.2 })
  const learned = scenarioClaims({ ...siege, peaksGB: recentPeaks(f.ws, 'frame_siege') })
  expect(learned).toEqual([{ peakGB: 3.6 }, { peakGB: 1.2 }, { peakGB: 1.2 }, { peakGB: 1.2 }])
  expect(claimed(learned)).toBe(apart({ peakGB: 3.6 }, { peakGB: 1.2 }))
  expect(claimed(learned)).toBeLessThan(claimed(scenarioClaims(siege)))
  // Only a drawn peak: the clients fall back on the headless default.
  const drawnOnly = scenarioClaims({ ...siege, peaksGB: { gpu: 3.6 } })
  expect(claimed(drawnOnly)).toBe(apart({ peakGB: 3.6 }, 'headless'))
})
