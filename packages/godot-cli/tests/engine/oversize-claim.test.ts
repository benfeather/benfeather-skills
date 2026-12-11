// A scenario's copies whose memory claim tops the machine's whole engine memory budget: refused up
// front, as taking all of it they would still not fit (#213).
import { ToolError } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it, vi } from 'vitest'

import { engineClaims, refuseOversizeClaim } from '../../src/core/engine-limits.ts'
import { fixture } from '../support/fixtures.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
  vi.unstubAllEnvs()
})

/**
 * The error `action` throws, or null when it throws none.
 * @param action - The action.
 * @returns The error `action` throws, or null when it throws none.
 */
function refusalOf(action: () => void): ToolError | null {
  try {
    action()
  } catch (error) {
    if (error instanceof ToolError) return error
    throw error
  }
  return null
}

/**
 * A run of `copies` drawn copies of `memoryGB` each, on a budget of 26.51 GB.
 * @param copies - The copies.
 * @param memoryGB - The memory gb.
 * @returns A run of `copies` drawn copies of `memoryGB` each, on a budget of 26.51 GB.
 */
function drawnRun(copies: number, memoryGB: number) {
  const f = fixture({ 'godot-cli.json': JSON.stringify({ version: 1 }) })
  cleanup.push(f.close)
  vi.stubEnv('GODOT_CLI_MEMORY_GB', '')
  vi.stubEnv('ENGINE_RUNTIME_MEMORY_BUDGET_GB', '26.51')
  return engineClaims(f.ws, copies, { recipe: { memoryGB }, claim: 'drawn' })
}

it("refuses a scenario's copies whose claim tops the whole budget, naming the recipe's fixes", () => {
  const refusal = refusalOf(() => {
    refuseOversizeClaim(drawnRun(4, 8), { headlessClients: false })
  })
  expect(refusal?.code).toBe('MEMORY_OVER_BUDGET')
  expect(refusal?.message).toContain('claim 32 GB of engine memory')
  expect(refusal?.message).toContain("more than the machine's whole 26.51 GB budget")
  expect(refusal?.details).toMatchObject({
    heldBy: [],
    instead: expect.stringMatching(/headlessClients.*lower its memoryGB/u) as unknown,
    claimGB: 32,
    budgetGB: 26.51,
    copies: 4,
  })
})

it('leaves a run already headless past its host the one fix of a lower memoryGB', () => {
  const refusal = refusalOf(() => {
    refuseOversizeClaim(drawnRun(4, 8), { headlessClients: true })
  })
  expect(refusal?.message).toMatch(/To fit, edit the recipe: lower its memoryGB\.$/u)
  expect(refusal?.details).toMatchObject({
    instead: expect.not.stringContaining('headlessClients') as unknown,
  })
})

it('lets a claim that fits, a single process over the budget and a run with admission off go ahead', () => {
  expect(
    refusalOf(() => {
      refuseOversizeClaim(drawnRun(3, 8), { headlessClients: false })
    }),
  ).toBeNull()
  expect(
    refusalOf(() => {
      refuseOversizeClaim(drawnRun(1, 40), { headlessClients: false })
    }),
  ).toBeNull()
  const over = drawnRun(4, 8)
  vi.stubEnv('ENGINE_RUNTIME_MEMORY_BUDGET_GB', '0')
  expect(
    refusalOf(() => {
      refuseOversizeClaim(over, { headlessClients: false })
    }),
  ).toBeNull()
})
