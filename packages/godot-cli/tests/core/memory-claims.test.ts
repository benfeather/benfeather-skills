// Which godot-dev launches claim the machine's engine memory (dev-runtime's memory-lease.ts): a
// capped engine run claims its cap while it runs, a wrapper claims nothing.
import '../../src/registry.ts'
import { chmodSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { memoryPool, poolStatus } from 'dev-runtime'
import { afterEach, beforeEach, expect, it } from 'vitest'

import { engineMemory } from '../../src/core/engine-limits.ts'
import { execute } from '../../src/core/operations.ts'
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
  'test claims one engine.memoryGB while its engine runs, and nothing after',
  async () => {
    const { f, claims } = claimingCheckout(
      { 'addons/gut/gut_cmdln.gd': 'extends SceneTree\n', 'tests/a_test.gd': 'extends GutTest\n' },
      '*gut_cmdln*',
      '',
    )
    await execute('test', {}, f.ws.root)
    const cap = defined(engineMemory(f.ws)).totalBytes
    expect(claims()).toEqual([`claim "slots": ${String(cap)}`])
    expect(poolStatus(memoryPool()).held).toBe(0)
  },
  60_000,
)

it.skipIf(!isolation)(
  "a 4-copy scenario claims its copies' caps together while it plays, and nothing after",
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
    const copy = defined(engineMemory(f.ws)).totalBytes
    const lines = claims()
    expect(lines).toHaveLength(4)
    for (const line of lines) expect(line).toBe(`claim "slots": ${String(4 * copy)}`)
    expect(poolStatus(memoryPool()).held).toBe(0)
  },
  60_000,
)

it.skipIf(!isolation)('render run claims nothing for the command it wraps', async () => {
  const f = fixture()
  fixtures.push(f)
  const forward = ['sh', '-c', 'echo "memory=${GODOT_DEV_MEMORY_HELD:-}"']
  const wrapped = await execute('render run', { forward }, f.ws.root)
  expect((wrapped.data as { output: string }).output).toMatch(/^memory=$/mu)
})
