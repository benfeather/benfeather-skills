// test's wide runs on the stand-in engine (fake-engine.ts): shards played at once, merged as one.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { withSlots } from 'dev-runtime'
import { afterEach, expect, it } from 'vitest'

import { godotPool } from '../../src/core/engine-limits.ts'
import { execute } from '../../src/core/operations.ts'
import '../../src/registry.ts'
import { fakeEngine } from '../support/fake-engine.ts'
import { defined, isolation, useFixtures } from '../support/fixtures.ts'

const setup = useFixtures()
afterEach(() => {
  delete process.env['GODOT']
  delete process.env['GODOT_DEV_SLOTS']
  delete process.env['CHECK_TEST_LIMIT']
  delete process.env['GODOT_DEV_SLOTS_HELD']
})

/** A fixture of `count` passing test files and `extra` ones, sharded at most `shards` ways. */
function wideRun(count: number, shards: number, extra: Readonly<Record<string, string>> = {}) {
  const files = Object.fromEntries(
    Array.from({ length: count }, (_, i) => [
      `tests/p${String(i).padStart(2, '0')}_test.gd`,
      'extends GutTest\n',
    ]),
  )
  const f = setup({
    'project.godot': '[application]\n',
    'addons/gut/gut_cmdln.gd': 'extends SceneTree\n',
    ...files,
    ...extra,
  })
  process.env['GODOT'] = fakeEngine(f.ws.root)
  f.write('godot-dev.json', JSON.stringify({ version: 1, devShell: 'none', tests: { shards } }))
  process.env['GODOT_DEV_SLOTS'] = '4'
  return f
}

it.skipIf(!isolation)(
  'splits a wide run into shards played at once and merges them into one result',
  async () => {
    const f = wideRun(24, 2)
    const wide = await execute('test', { grep: 'p23_test' }, f.ws.root)
    const data = wide.data as {
      passed: number
      shards: number
      log: string
      junit: string
      lines: string[]
    }
    expect(data).toMatchObject({ passed: 24, shards: 2 })
    const log = readFileSync(data.log, 'utf8')
    expect(log).toContain('==== shard 1 of 2 (12 files)')
    expect(log).toContain('==== shard 2 of 2 (12 files)')
    expect(data.lines).toEqual(['res://tests/p23_test.gd'])
    expect(readFileSync(data.junit, 'utf8').match(/<testsuite /gu)).toHaveLength(24)
    // Each file's seconds are kept for the next run's balance.
    const times = readFileSync(join(f.ws.root, '.tmp/godot-dev/gut-times.jsonl'), 'utf8')
    expect(times.trimEnd().split('\n')).toHaveLength(24)
    // A run under twice the fewest files a shard plays stays one process.
    const narrow = await execute('test', { names: ['p01', 'p02'] }, f.ws.root)
    expect(narrow.data).not.toHaveProperty('shards')
  },
  60_000,
)

it.skipIf(!isolation)(
  'a hang in one shard fails the run naming the shard, and the other shard keeps its verdicts',
  async () => {
    const f = wideRun(21, 2, { 'tests/hang_test.gd': 'extends GutTest\n' })
    process.env['CHECK_TEST_LIMIT'] = '2'
    const wide = await execute('test', {}, f.ws.root)
    expect(wide.error?.code).toBe('TESTS_FAILED')
    const details = defined(wide.error).details as {
      passed: number
      problem: string
      failed: { test: string }[]
    }
    expect(details.problem).toMatch(/^shard \d of 2 \(11 files\): it reached the run's cap of 2 s/u)
    expect(details.failed.map((r) => r.test)).toContain('tests/hang_test.gd')
    expect(details.passed).toBeGreaterThanOrEqual(11)
    // A run with a problem keeps no seconds.
    expect(existsSync(join(f.ws.root, '.tmp/godot-dev/gut-times.jsonl'))).toBe(false)
  },
  60_000,
)

it.skipIf(!isolation)(
  'a run inside an engine slot it inherits plays in one process, not shards sharing the grant',
  async () => {
    const f = wideRun(24, 2)
    const inside = await withSlots(f.ws, 1, { pool: godotPool(f.ws) }, (env) => {
      process.env['GODOT_DEV_SLOTS_HELD'] = env['GODOT_DEV_SLOTS_HELD']
      return execute('test', {}, f.ws.root)
    })
    expect(inside.error).toBeNull()
    expect(inside.data).toMatchObject({ passed: 24 })
    expect(inside.data).not.toHaveProperty('shards')
  },
  60_000,
)
