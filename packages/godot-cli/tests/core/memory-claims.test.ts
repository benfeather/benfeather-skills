// Which godot-cli launches claim the machine's engine memory, and how much: an engine run claims
// what it is expected to hold while it runs, a wrapper the one engine it expects.
import { chmodSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { memoryPool, poolStatus, ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { z } from 'zod'

import { engineClaims, type ClaimBasis, type ClaimRun } from '../../src/core/engine-limits.ts'
import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { recentPeaks, recordPlayTime } from '../../src/scenario/play-times.ts'
import { scenarioClaims } from '../../src/workers/scenario-engines.ts'
import { testPools } from '../support/admissions.ts'
import { defined, fixture, inNamespace } from '../support/fixtures.ts'

await loadOperations()

/**
 * What `copies` engines of `run` in `ws` claim together, and their caps together.
 * @param ws - The checkout.
 * @param copies - The copies.
 * @param run - The run.
 * @returns What `copies` engines of `run` in `ws` claim together, and their caps together.
 */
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
  ownEnv()['ENGINE_RUNTIME_MEMORY_BUDGET_GB'] = '64'
})
afterEach(() => {
  delete ownEnv()['GODOT']
  delete ownEnv()['ENGINE_RUNTIME_MEMORY_BUDGET_GB']
  for (const f of fixtures.splice(0)) f.close()
})

/**
 * A checkout whose stand-in engine, when its arguments match `launch` (a shell case pattern),
 * appends the bytes of the memory claim it runs inside to a file, one line a process, then plays
 * `then`; and a reader of that file.
 * @param files - The files.
 * @param launch - The launch.
 * @param then - What follows.
 * @returns A checkout whose stand-in engine, when its arguments match `launch`.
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
held=$(sed -n 's/.*"memory": *"\\([^"]*\\)".*/\\1/p' "${admissions}/$ENGINE_RUNTIME_ADMISSION.json")
case "$*" in ${launch}) echo "claim $(grep -ho '"slots": [0-9]*' "${holders}/$held.json")" >> ${seen} ;; esac
${then}
`,
  )
  chmodSync(engine, 0o755)
  ownEnv()['GODOT'] = engine
  return { f, claims: () => readFileSync(seen, 'utf8').trim().split('\n') }
}

inNamespace(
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

inNamespace(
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

inNamespace(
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
        'godot-cli.json': JSON.stringify({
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

inNamespace(
  'render run claims the one engine it expects while its command runs, and nothing after',
  async () => {
    const f = fixture()
    fixtures.push(f)
    const admissions = join(testPools(), 'admissions')
    const holders = join(memoryPool().directory, 'holders')
    const forward = [
      'sh',
      '-c',
      `held=$(sed -n 's/.*"memory": *"\\([^"]*\\)".*/\\1/p' "${admissions}/$ENGINE_RUNTIME_ADMISSION.json"); grep -ho '"slots": [0-9]*' "${holders}/$held.json"`,
    ]
    const wrapped = await execute('render run', { forward }, f.ws.root)
    const drawn = claimOf(f.ws, 1, { claim: 'drawn' }).claimBytes
    expect(z.looseObject({ output: z.string() }).parse(wrapped.data).output).toContain(
      `"slots": ${String(drawn)}`,
    )
    expect(poolStatus(memoryPool()).held).toBe(0)
  },
  60_000,
)

inNamespace(
  'a configured tests.command runs inside one headless claim, given back once it ends',
  async () => {
    const f = fixture({ 'project.godot': '[application]\n' })
    fixtures.push(f)
    const holders = join(memoryPool().directory, 'holders')
    const admissions = join(testPools(), 'admissions')
    const show = `held=$(sed -n 's/.*"memory": *"\\([^"]*\\)".*/\\1/p' "${admissions}/$ENGINE_RUNTIME_ADMISSION.json"); grep -ho '"slots": [0-9]*' "${holders}/$held.json"`
    const tests = { command: ['sh', '-c', show] }
    f.write('godot-cli.json', JSON.stringify({ version: 1, devShell: 'none', tests }))
    const run = await execute('test', {}, f.ws.root)
    const claim = defined(engineClaims(f.ws)[0]).memory.claimBytes
    expect(readFileSync(z.looseObject({ log: z.string() }).parse(run.data).log, 'utf8')).toContain(
      `"slots": ${String(claim)}`,
    )
    expect(poolStatus(memoryPool()).held).toBe(0)
  },
  60_000,
)
