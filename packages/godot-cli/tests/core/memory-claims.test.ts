// Which godot-dev launches claim the machine's engine memory, and how much: an engine run claims
// what it is expected to hold while it runs, a wrapper the one engine it expects.
import '../../src/registry.ts'
import { chmodSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { memoryPool, poolStatus } from 'dev-runtime'
import { afterEach, beforeEach, expect, it } from 'vitest'

import { engineCaller } from '../../src/core/engine-admission.ts'
import { engineClaims, type ClaimBasis, type ClaimRun } from '../../src/core/engine-limits.ts'
import { engine } from '../../src/core/environment.ts'
import { execute } from '../../src/core/operations.ts'
import { recentPeaks, recordPlayTime } from '../../src/scenario/play-times.ts'
import { scenarioClaims } from '../../src/workers/scenario.ts'
import { rootContext, testPools } from '../support/admissions.ts'
import { fixture, isolation } from '../support/fixtures.ts'
import { heldGrant } from '../support/held-grant.ts'

/** What `copies` engines of `run` in `ws` claim together, and their caps together. */
function claimOf(ws: Parameters<typeof engineClaims>[0], copies = 1, run: ClaimRun = {}) {
  const engines = engineClaims(ws, copies, run)
  return {
    claimBytes: engines.reduce((sum, { memory }) => sum + memory.claimBytes, 0),
    totalBytes: engines.reduce((sum, { memory }) => sum + (memory.limitBytes ?? 0), 0),
  }
}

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
  const admissions = join(testPools(), 'admissions')
  const engine = join(f.ws.root, '.tmp/godot')
  f.write('.tmp/.keep', '')
  writeFileSync(
    engine,
    `#!/bin/sh
case "$*" in *--version*) echo 4.7.0.stable; exit 0 ;; esac
held=$(sed -n 's/.*"memory": *"\\([^"]*\\)".*/\\1/p' "${admissions}/$DEV_RUNTIME_ADMISSION.json")
case "$*" in ${launch}) echo "claim $(grep -ho '"slots": [0-9]*' "${holders}/$held.json")" >> ${seen} ;; esac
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
    const limit = claimOf(f.ws)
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
    const copy = claimOf(f.ws).claimBytes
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

it.skipIf(!isolation)(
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
    const ctx = rootContext(f.ws, { env: { ...process.env, GODOT: godot } })
    const claimed = async (args: readonly string[]) =>
      (await engine(ctx, ['--path', f.ws.root, '-s', 'res://x.gd', ...args])).output.trim()
    const drawn = `"slots": ${String(claimOf(f.ws, 1, { claim: 'drawn' }).claimBytes)}`
    const headless = `"slots": ${String(claimOf(f.ws).claimBytes)}`
    expect(drawn).not.toBe(headless)
    expect(await claimed(['--', '--headless'])).toBe(drawn)
    expect(await claimed(['--headless'])).toBe(headless)
  },
  60_000,
)

it('a drawn run claims its whole limit, a learned peak its headroom, and neither more than the limit', () => {
  const f = fixture({ 'godot-dev.json': JSON.stringify({ version: 1, engine: { memoryGB: 8 } }) })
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
  const f = fixture({ 'godot-dev.json': JSON.stringify({ version: 1, engine: { memoryGB: 8 } }) })
  fixtures.push(f)
  const siege = {
    recipe: { alone: false, early: 2 },
    render: 'gpu' as const,
    headlessClients: true as const,
  }
  const claimGB = (claim: readonly ClaimBasis[]) => claimOf(f.ws, 4, { claim }).claimBytes / 2 ** 30
  // No plays: the host its whole 8 GB, each client the 3 GB headless default.
  expect(scenarioClaims(siege)).toEqual(['drawn', 'headless', 'headless', 'headless'])
  expect(claimGB(scenarioClaims(siege))).toBe(17)
  // Plays drawn and headless: the host claims the drawn peak, each client the headless one.
  const at = new Date().toISOString()
  const play = { name: 'frame_siege', seconds: 20, ok: true, at }
  await recordPlayTime(f.ws, { ...play, render: 'gpu', peakGB: 3.6 })
  await recordPlayTime(f.ws, { ...play, render: 'headless', peakGB: 1.2 })
  const learned = scenarioClaims({ ...siege, peaksGB: recentPeaks(f.ws, 'frame_siege') })
  expect(learned).toEqual([{ peakGB: 3.6 }, { peakGB: 1.2 }, { peakGB: 1.2 }, { peakGB: 1.2 }])
  // 3.6 GB × 1.25 is 4.5; 1.2 GB × 1.25 rounds up to 1.5, three times.
  expect(claimGB(learned)).toBe(9)
  // Only a drawn peak: the clients fall back on the headless default.
  expect(claimGB(scenarioClaims({ ...siege, peaksGB: { gpu: 3.6 } }))).toBe(13.5)
})

it('a godot-dev launch admits under the memory floor its settings name', () => {
  const f = fixture()
  fixtures.push(f)
  // The suite's setup turns the floor off; this run sets one.
  const before = process.env['GODOT_DEV_MEMORY_FLOOR_GB']
  process.env['GODOT_DEV_MEMORY_FLOOR_GB'] = '5'
  try {
    expect(engineCaller(rootContext(f.ws)).floor).toMatchObject({
      floorGB: 5,
      setting: 'GODOT_DEV_MEMORY_FLOOR_GB in the environment',
    })
  } finally {
    process.env['GODOT_DEV_MEMORY_FLOOR_GB'] = before
  }
})

it.skipIf(!isolation)(
  'render run claims the one engine it expects while its command runs, and nothing after',
  async () => {
    const f = fixture()
    fixtures.push(f)
    const admissions = join(testPools(), 'admissions')
    const holders = join(memoryPool().directory, 'holders')
    const forward = [
      'sh',
      '-c',
      `held=$(sed -n 's/.*"memory": *"\\([^"]*\\)".*/\\1/p' "${admissions}/$DEV_RUNTIME_ADMISSION.json"); grep -ho '"slots": [0-9]*' "${holders}/$held.json"`,
    ]
    const wrapped = await execute('render run', { forward }, f.ws.root)
    const drawn = claimOf(f.ws, 1, { claim: 'drawn' }).claimBytes
    expect((wrapped.data as { output: string }).output).toContain(`"slots": ${String(drawn)}`)
    expect(poolStatus(memoryPool()).held).toBe(0)
  },
  60_000,
)
