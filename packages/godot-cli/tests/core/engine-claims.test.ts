// What a godot-cli engine launch admits under: the claim its own arguments draw, and the memory
// floor its settings name.
import { chmodSync } from 'node:fs'
import { join } from 'node:path'

import { ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it, vi } from 'vitest'

import { engineCaller } from '../../src/core/engine-admission.ts'
import {
  engineClaims,
  memoryReport,
  refuseOversizeClaim,
  type ClaimBasis,
} from '../../src/core/engine-limits.ts'
import { engine } from '../../src/core/environment.ts'
import { rootContext } from '../support/admissions.ts'
import { defined, fixture, inIsolation, testLimitMs } from '../support/fixtures.ts'
import { heldGrant } from '../support/held-grant.ts'

const fixtures: ReturnType<typeof fixture>[] = []
afterEach(() => {
  for (const f of fixtures.splice(0)) f.close()
})

inIsolation(
  "an engine run claims as Godot's own arguments draw: --headless after -- is the script's, so it claims drawn (#235)",
  async () => {
    const f = fixture({ 'project.godot': '[application]\n' })
    fixtures.push(f)
    const godot = join(f.ws.root, '.tmp/godot')
    f.write(
      '.tmp/godot',
      `#!/bin/sh\ncase "$*" in *--version*) echo 4.7.0.stable; exit 0 ;; esac\necho ${heldGrant('memory', true)}\n`,
    )
    chmodSync(godot, 0o755)
    // Admission reads the budget from the run's env: room for a whole drawn claim on any machine.
    const ctx = rootContext(f.ws, {
      env: { ...ownEnv(), GODOT: godot, ENGINE_RUNTIME_MEMORY_BUDGET_GB: '64' },
    })
    const claimed = async (args: readonly string[]) =>
      (await engine(ctx, ['--path', f.ws.root, '-s', 'res://x.gd', ...args])).output.trim()
    const claim = (basis: ClaimBasis) =>
      `"slots": ${String(defined(engineClaims(f.ws, 1, { claim: basis })[0]).memory.claimBytes)}`
    const drawn = claim('drawn')
    const headless = claim('headless')
    expect(drawn).not.toBe(headless)
    expect(await claimed(['--', '--headless'])).toBe(drawn)
    expect(await claimed(['--headless'])).toBe(headless)
  },
  testLimitMs,
)

it('a godot-cli launch admits under the memory floor its settings name', () => {
  const f = fixture()
  fixtures.push(f)
  // The suite's setup turns the floor off; this run sets one.
  const before = ownEnv()['GODOT_CLI_MEMORY_FLOOR_GB']
  ownEnv()['GODOT_CLI_MEMORY_FLOOR_GB'] = '5'
  try {
    expect(engineCaller(rootContext(f.ws)).floor).toMatchObject({
      floorGB: 5,
      setting: 'GODOT_CLI_MEMORY_FLOOR_GB in the environment',
    })
  } finally {
    ownEnv()['GODOT_CLI_MEMORY_FLOOR_GB'] = before
  }
})

it('with no memory limit a drawn process claims as a headless one, and doctor names the watchdog alone', () => {
  const f = fixture({
    'godot-cli.json': JSON.stringify({ version: 1, devShell: 'none', engine: { memoryGB: 0 } }),
  })
  fixtures.push(f)
  const [drawn, headless] = engineClaims(f.ws, 2, { claim: ['drawn'] })
  expect(defined(drawn).memory).toMatchObject({ limitBytes: undefined })
  expect(defined(drawn).memory.claimBytes).toBe(defined(headless).memory.claimBytes)
  expect(defined(headless).render).toBe('headless')
  expect(memoryReport(f.ws, {})).toMatchObject({ processLimitGB: 0, scope: 'watchdog only' })
  // Uncapped copies are refused only when their claims pass the whole budget.
  vi.stubEnv('ENGINE_RUNTIME_MEMORY_BUDGET_GB', '64')
  try {
    expect(() => {
      refuseOversizeClaim(engineClaims(f.ws, 4, { claim: 'drawn' }), { headlessClients: false })
    }).not.toThrow()
  } finally {
    vi.unstubAllEnvs()
  }
})
