// What a godot-cli engine launch admits under: the claim its own arguments draw, and the memory
// floor its settings name.
import { chmodSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { engineCaller } from '../../src/core/engine-admission.ts'
import { engineClaims, type ClaimBasis } from '../../src/core/engine-limits.ts'
import { engine } from '../../src/core/environment.ts'
import { rootContext } from '../support/admissions.ts'
import { defined, fixture, inNamespace } from '../support/fixtures.ts'
import { heldGrant } from '../support/held-grant.ts'

const fixtures: ReturnType<typeof fixture>[] = []
afterEach(() => {
  for (const f of fixtures.splice(0)) f.close()
})

inNamespace(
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
      env: { ...process.env, GODOT: godot, ENGINE_RUNTIME_MEMORY_BUDGET_GB: '64' },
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
  60_000,
)

it('a godot-cli launch admits under the memory floor its settings name', () => {
  const f = fixture()
  fixtures.push(f)
  // The suite's setup turns the floor off; this run sets one.
  const before = process.env['GODOT_CLI_MEMORY_FLOOR_GB']
  process.env['GODOT_CLI_MEMORY_FLOOR_GB'] = '5'
  try {
    expect(engineCaller(rootContext(f.ws)).floor).toMatchObject({
      floorGB: 5,
      setting: 'GODOT_CLI_MEMORY_FLOOR_GB in the environment',
    })
  } finally {
    process.env['GODOT_CLI_MEMORY_FLOOR_GB'] = before
  }
})
