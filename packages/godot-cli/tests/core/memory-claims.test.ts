// Which godot-cli launches claim the machine's engine memory, and how much: an engine run claims
// what it is expected to hold while it runs, a wrapper the one engine it expects.
import { chmodSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { memoryPool, poolStatus, ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, beforeEach, expect } from 'vitest'
import { z } from 'zod'

import { recordPlayTime } from '../../src/scenario/play-times.ts'
import { testPools } from '../support/admissions.ts'
import { claimOf } from '../support/claim-of.ts'
import { drawnRender, fixture, inIsolation, testLimitMs } from '../support/fixtures.ts'
import { execute } from '../support/in-process.ts'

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

inIsolation(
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
  testLimitMs,
)

inIsolation(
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
  testLimitMs,
)

inIsolation(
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
  testLimitMs,
)

inIsolation(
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
    const wrapped = await execute('render run', { forward, mode: drawnRender }, f.ws.root)
    const drawn = claimOf(f.ws, 1, { claim: 'drawn' }).claimBytes
    expect(z.looseObject({ output: z.string() }).parse(wrapped.data).output).toContain(
      `"slots": ${String(drawn)}`,
    )
    expect(poolStatus(memoryPool()).held).toBe(0)
  },
  testLimitMs,
)

inIsolation(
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
    const { claimBytes: claim } = claimOf(f.ws)
    expect(readFileSync(z.looseObject({ log: z.string() }).parse(run.data).log, 'utf8')).toContain(
      `"slots": ${String(claim)}`,
    )
    expect(poolStatus(memoryPool()).held).toBe(0)
  },
  testLimitMs,
)
