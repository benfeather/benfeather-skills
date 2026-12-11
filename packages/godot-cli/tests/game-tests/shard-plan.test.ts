// How many shards a wide run plays: bounded by the profile, the engine slots and the claims the
// machine's engine memory has room for.
import { ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'

import { planShards } from '../../src/game-tests/shard-plan.ts'
import { rootContext } from '../support/admissions.ts'
import { restoreEnv, useFixtures } from '../support/fixtures.ts'

const setup = useFixtures()
const env = ownEnv()
const saved = ['ENGINE_RUNTIME_SLOTS', 'ENGINE_RUNTIME_MEMORY_BUDGET_GB'].map(
  (name) => [name, env[name]] as const,
)
afterEach(() => {
  for (const [name, value] of saved) restoreEnv(name, value)
})

const tests = Array.from({ length: 40 }, (_, i) => `tests/t${i}_test.gd`)

/**
 * The shards a run of `tests` plays under a per-process memory limit of `memoryGB`.
 * @param memoryGB - The memory gb.
 * @returns The shards a run of `tests` plays under a per-process memory limit of `memoryGB`.
 */
function shardsUnder(memoryGB: number): number {
  const f = setup({ 'project.godot': '' })
  const profile = { version: 1, devShell: 'none', tests: { shards: 4 }, engine: { memoryGB } }
  f.write('godot-cli.json', JSON.stringify(profile))
  return planShards(rootContext(f.ws), tests).length
}

it('plays fewer shards where memory claims bind, and is bound by slots alone without a limit', () => {
  env['ENGINE_RUNTIME_SLOTS'] = '4'
  env['ENGINE_RUNTIME_MEMORY_BUDGET_GB'] = '1'
  const limited = shardsUnder(8)
  const unlimited = shardsUnder(0)
  expect(limited).toBeLessThan(unlimited)
  expect(unlimited).toBe(4)
})
