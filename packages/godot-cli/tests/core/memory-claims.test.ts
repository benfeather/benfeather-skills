// Which godot-dev launches claim the machine's engine memory (dev-runtime's memory-lease.ts), and
// how much: a capped engine run claims what it is expected to hold while it runs, a wrapper nothing.
import '../../src/registry.ts'
import { chmodSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { memoryPool, poolStatus } from 'dev-runtime'
import { afterEach, beforeEach, expect, it } from 'vitest'

import { engineMemory, type MemoryClaim } from '../../src/core/engine-limits.ts'
import { execute } from '../../src/core/operations.ts'
import { recentPeaks, recordPlayTime } from '../../src/scenario/play-times.ts'
import { scenarioClaims } from '../../src/workers/scenario.ts'
import { defined, fixture, isolation } from '../support/fixtures.ts'

const fixtures: ReturnType<typeof fixture>[] = []
beforeEach(() => {
  // Room for a 4-copy scenario at the default cap on any machine.
  process.env['GODOT_DEV_MEMORY_BUDGET_GB'] = '64'
})
afterEach(() => {
  delete process.env['GODOT']
  delete process.env['GODOT_DEV_MEMORY_BUDGET_GB']
  for (const f of fixtures.splice(0)) f.close()
})

/**
 * A checkout whose stand-in engine, when its arguments match `launch` (a shell case pattern),
 * appends the bytes of the memory claim it runs inside to a file, one line a process, then plays
 * `then`; and a reader of that file.
 */
function claimingCheckout(files: Readonly<Record<string, string>>, launch: string, then: string) {
  const f = fixture({ 'project.godot': '[application]\n', ...files })
  fixtures.push(f)
  const seen = join(f.ws.root, '.tmp/claims')
  const holders = join(memoryPool().directory, 'holders')
  const engine = join(f.ws.root, '.tmp/godot')
  f.write('.tmp/.keep', '')
  writeFileSync(
    engine,
    `#!/bin/sh
case "$*" in *--version*) echo 4.7.0.stable; exit 0 ;; esac
case "$*" in ${launch}) echo "claim $(grep -ho '"slots": [0-9]*' "${holders}/$GODOT_DEV_MEMORY_HELD.json")" >> ${seen} ;; esac
${then}
`,
  )
  chmodSync(engine, 0o755)
  process.env['GODOT'] = engine
  return { f, claims: () => readFileSync(seen, 'utf8').trim().split('\n') }
}

it.skipIf(!isolation)(
  'test claims a headless process, less than its cap, while its engine runs, and nothing after',
  async () => {
    const { f, claims } = claimingCheckout(
      { 'addons/gut/gut_cmdln.gd': 'extends SceneTree\n', 'tests/a_test.gd': 'extends GutTest\n' },
      '*gut_cmdln*',
      '',
    )
    await execute('test', {}, f.ws.root)
    const limit = defined(engineMemory(f.ws))
    expect(claims()).toEqual([`claim "slots": ${String(limit.claimBytes)}`])
    expect(limit.claimBytes).toBeLessThan(limit.totalBytes)
    expect(poolStatus(memoryPool()).held).toBe(0)
  },
  60_000,
)

it.skipIf(!isolation)(
  "a 4-copy headless scenario without plays claims its copies' headless claims together while it plays, and nothing after",
  async () => {
    const { f, claims } = claimingCheckout(
      { 'tests/scenarios/drive.gd': 'extends SceneTree\n', 'tests/scenarios/recipes.json': '{}' },
      '*',
      'echo Hosting\necho "Scenario: 1 checks, 0 failures"',
    )
    f.write('.tmp/draft.gd', 'extends Node\n')
    // A host, two early peers and a client.
    const result = await execute('scenario run', { names: ['.tmp/draft.gd'], early: 2 }, f.ws.root)
    expect(result.error).toBeNull()
    const copy = defined(engineMemory(f.ws)).claimBytes
    const lines = claims()
    expect(lines).toHaveLength(4)
    for (const line of lines) expect(line).toBe(`claim "slots": ${String(4 * copy)}`)
    expect(poolStatus(memoryPool()).held).toBe(0)
  },
  60_000,
)

it.skipIf(!isolation)(
  "the issue's smoke run: a 3-copy headless scenario that peaked at 2.4 GB claims about 9 GB of its 24 GB limit",
  async () => {
    const recipe = { script: 'tests/scenarios/a.gd', args: [], alone: false, early: 1 }
    const { f, claims } = claimingCheckout(
      {
        'tests/scenarios/drive.gd': 'extends SceneTree\n',
        'tests/scenarios/a.gd': 'extends Node\n',
        'tests/scenarios/recipes.json': JSON.stringify({
          smoke: { ...recipe, late: null, lateWait: 1 },
        }),
        'godot-dev.json': JSON.stringify({
          version: 1,
          devShell: 'none',
          // A headless claim apart from the learned one, so the test sees which it took.
          engine: { memoryGB: 8, headlessClaimGB: 1 },
          scenarios: {
            manifest: 'tests/scenarios/recipes.json',
            runner: 'tests/scenarios/drive.gd',
          },
        }),
      },
      '*',
      'echo Hosting\necho "Scenario: 1 checks, 0 failures"',
    )
    const at = new Date().toISOString()
    await recordPlayTime(f.ws, {
      name: 'smoke',
      render: 'headless',
      seconds: 9,
      peakGB: 2.4,
      ok: true,
      at,
    })
    const result = await execute('scenario run', { names: ['smoke'] }, f.ws.root)
    expect(result.error).toBeNull()
    const lines = claims()
    expect(lines).toHaveLength(3)
    for (const line of lines) expect(line).toBe(`claim "slots": ${String(9 * 2 ** 30)}`)
  },
  60_000,
)

it('a drawn run claims its whole limit, a learned peak its headroom, and neither more than the limit', () => {
  const f = fixture({ 'godot-dev.json': JSON.stringify({ version: 1, engine: { memoryGB: 8 } }) })
  fixtures.push(f)
  const drawn = defined(engineMemory(f.ws, 2, { claim: 'drawn' }))
  expect(drawn.claimBytes).toBe(drawn.totalBytes)
  const headless = defined(engineMemory(f.ws, 2))
  const learned = defined(engineMemory(f.ws, 2, { claim: { peakGB: 4 } }))
  expect(learned.claimBytes).toBeGreaterThan(4 * 2 * 2 ** 30)
  expect(learned.claimBytes).toBeLessThan(learned.totalBytes)
  expect(headless.claimBytes).toBeLessThan(learned.claimBytes)
  const runaway = defined(engineMemory(f.ws, 2, { claim: { peakGB: 9 } }))
  expect(runaway.claimBytes).toBe(runaway.totalBytes)
})

it("a headlessClients run claims each copy by how it draws: frame_siege's drawn host and three headless clients", async () => {
  const f = fixture({ 'godot-dev.json': JSON.stringify({ version: 1, engine: { memoryGB: 8 } }) })
  fixtures.push(f)
  const siege = {
    recipe: { alone: false, early: 2 },
    render: 'gpu' as const,
    headlessClients: true as const,
  }
  const claimOf = (claim: readonly MemoryClaim[]) =>
    defined(engineMemory(f.ws, 4, { claim })).claimBytes / 2 ** 30
  // No plays: the host its whole 8 GB, each client the 3 GB headless default.
  expect(scenarioClaims(siege)).toEqual(['drawn', 'headless', 'headless', 'headless'])
  expect(claimOf(scenarioClaims(siege))).toBe(17)
  // Plays drawn and headless: the host claims the drawn peak, each client the headless one.
  const at = new Date().toISOString()
  const play = { name: 'frame_siege', seconds: 20, ok: true, at }
  await recordPlayTime(f.ws, { ...play, render: 'gpu', peakGB: 3.6 })
  await recordPlayTime(f.ws, { ...play, render: 'headless', peakGB: 1.2 })
  const learned = scenarioClaims({ ...siege, peaksGB: recentPeaks(f.ws, 'frame_siege') })
  expect(learned).toEqual([{ peakGB: 3.6 }, { peakGB: 1.2 }, { peakGB: 1.2 }, { peakGB: 1.2 }])
  // 3.6 GB × 1.25 is 4.5; 1.2 GB × 1.25 rounds up to 1.5, three times.
  expect(claimOf(learned)).toBe(9)
  // Only a drawn peak: the clients fall back on the headless default.
  expect(claimOf(scenarioClaims({ ...siege, peaksGB: { gpu: 3.6 } }))).toBe(13.5)
})

it('a capped engine run carries the memory floor its watchdog stops it under, past its claim', () => {
  const f = fixture()
  fixtures.push(f)
  // The suite's setup turns the floor off; this run sets one.
  const before = process.env['GODOT_DEV_MEMORY_FLOOR_GB']
  process.env['GODOT_DEV_MEMORY_FLOOR_GB'] = '5'
  try {
    expect(defined(engineMemory(f.ws)).floor).toMatchObject({
      floorGB: 5,
      setting: 'GODOT_DEV_MEMORY_FLOOR_GB in the environment',
    })
  } finally {
    process.env['GODOT_DEV_MEMORY_FLOOR_GB'] = before
  }
})

it.skipIf(!isolation)('render run claims nothing for the command it wraps', async () => {
  const f = fixture()
  fixtures.push(f)
  const forward = ['sh', '-c', 'echo "memory=${GODOT_DEV_MEMORY_HELD:-}"']
  const wrapped = await execute('render run', { forward }, f.ws.root)
  expect((wrapped.data as { output: string }).output).toMatch(/^memory=$/mu)
})
