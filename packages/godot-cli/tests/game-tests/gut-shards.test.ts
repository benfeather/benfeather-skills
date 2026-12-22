// test's wide runs on the stand-in engine (fake-engine.ts): shards played at once, merged as one.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, vi } from 'vitest'
import { z } from 'zod'

import { holdSlots } from '../support/admissions.ts'
import { fakeEngine } from '../support/fake-engine.ts'
import { defined, inIsolation, useFixtures, testLimitMs, until } from '../support/fixtures.ts'
import { caseNames, mergeFailure, passedTests } from '../support/gut-run.ts'
import { execute } from '../support/in-process.ts'

/**
 * The launch, by its log's name, whose admission waits for `ready` and then admits with no wait
 * (ENGINE_RUNTIME_SLOT_WAIT 0, as a root caller inside the admission it ran in), so a busy pool refuses
 * it at once: a hold at the boundary to the machine's pool.
 */
const admission = vi.hoisted(() => ({
  refused: undefined as
    | Readonly<{ refuses: (log: string) => boolean; ready: () => Promise<void> }>
    | undefined,
}))
vi.mock(import('../../src/core/environment.ts'), async (importOriginal) => {
  const real = await importOriginal()
  return {
    ...real,
    engine: async (...args: Readonly<Parameters<typeof real.engine>>) => {
      const [ctx, engineArgs, options] = args
      const { refused } = admission
      if (refused === undefined || options === undefined || !refused.refuses(options.log ?? ''))
        return real.engine(...args)
      await refused.ready()
      // A root caller inside the same admission, so the wait it sets is its own.
      const { admission: turn, ...root } = ctx
      const env = { ...(turn?.env ?? ctx.env), ENGINE_RUNTIME_SLOT_WAIT: '0' }
      return real.engine({ ...root, env }, engineArgs, { ...options, env: options.env ?? ctx.env })
    },
  }
})

const setup = useFixtures()
afterEach(() => {
  admission.refused = undefined
  delete ownEnv()['GODOT']
  delete ownEnv()['ENGINE_RUNTIME_SLOTS']
  delete ownEnv()['ENGINE_RUNTIME_MEMORY_BUDGET_GB']
  delete ownEnv()['CHECK_TEST_LIMIT']
  delete ownEnv()['ENGINE_RUNTIME_SLOT_WAIT']
  vi.restoreAllMocks()
})

/**
 * A fixture of `count` passing test files and `extra` ones, sharded at most `shards` ways.
 * @param count - The count.
 * @param shards - The shards.
 * @param extra - The extra.
 * @returns A fixture of `count` passing test files and `extra` ones, sharded at most `shards` ways.
 */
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
  ownEnv()['GODOT'] = fakeEngine(f.ws.root)
  f.write('godot-cli.json', JSON.stringify({ version: 1, devShell: 'none', tests: { shards } }))
  ownEnv()['ENGINE_RUNTIME_SLOTS'] = '4'
  // Room for every shard's memory claim on any machine, so slots and the profile bound the count.
  ownEnv()['ENGINE_RUNTIME_MEMORY_BUDGET_GB'] = '64'
  return f
}

inIsolation(
  'splits a wide run into shards played at once and merges them into one result',
  async () => {
    const f = wideRun(24, 2)
    const wide = await execute('test', { grep: 'p23_test' }, f.ws.root)
    const data = z
      .looseObject({
        shards: z.number(),
        log: z.string(),
        junit: z.string(),
        lines: z.array(z.string()),
      })
      .parse(wide.data)
    expect(data).toMatchObject({ ...passedTests(24), shards: 2 })
    const log = readFileSync(data.log, 'utf8')
    expect(log).toContain('==== shard 1 of 2 (12 files)')
    expect(log).toContain('==== shard 2 of 2 (12 files)')
    expect(data.lines).toEqual(['res://tests/p23_test.gd'])
    // Each shard's scratch folder is made, but a run whose tests wrote none names none.
    expect(data).not.toHaveProperty('scratch')
    expect(readFileSync(data.junit, 'utf8').match(/<testsuite /gu)).toHaveLength(24)
    // Each file's seconds are kept for the next run's balance.
    const times = readFileSync(join(f.ws.root, '.tmp/godot-cli/gut-times.jsonl'), 'utf8')
    expect(times.trimEnd().split('\n')).toHaveLength(24)
    // A run under twice the fewest files a shard plays stays one process.
    const narrow = await execute('test', { names: ['p01', 'p02'] }, f.ws.root)
    expect(narrow.data).not.toHaveProperty('shards')
  },
  testLimitMs,
)

inIsolation(
  'a hang in one shard fails the run naming the shard, and the other shard keeps its verdicts',
  async () => {
    const f = wideRun(21, 2, { 'tests/hang_test.gd': 'extends GutTest\n' })
    ownEnv()['CHECK_TEST_LIMIT'] = '2'
    const wide = await execute('test', {}, f.ws.root)
    expect(wide.error?.code).toBe('TESTS_FAILED')
    const details = z.looseObject({ problem: z.string() }).parse(defined(wide.error).details)
    expect(details.problem).toMatch(/^shard \d of 2 \(11 files\): it reached the run's cap of 2 s/u)
    expect(caseNames(details, false)).toContain('hang_test')
    expect(caseNames(details, true).length).toBeGreaterThanOrEqual(11)
    // A run with a problem keeps no seconds.
    expect(existsSync(join(f.ws.root, '.tmp/godot-cli/gut-times.jsonl'))).toBe(false)
  },
  testLimitMs,
)

inIsolation(
  'a run inside an engine slot it inherits plays in one process, not shards sharing the grant',
  async () => {
    const f = wideRun(24, 2)
    const parent = await holdSlots(f.ws, 1, 'verify')
    vi.stubEnv('ENGINE_RUNTIME_ADMISSION', parent.held.env['ENGINE_RUNTIME_ADMISSION'])
    let inside: Awaited<ReturnType<typeof execute>>
    try {
      inside = await execute('test', {}, f.ws.root)
    } finally {
      vi.unstubAllEnvs()
      await parent.release()
    }
    expect(inside.error).toBeNull()
    expect(inside.data).toMatchObject(passedTests(24))
    expect(inside.data).not.toHaveProperty('shards')
  },
  testLimitMs,
)

inIsolation(
  'gives each shard a scratch folder of its own, so sibling shards may write the same name',
  async () => {
    const f = wideRun(20, 2, {
      'tests/x0_scratch_test.gd': 'extends GutTest\n',
      'tests/x1_scratch_test.gd': 'extends GutTest\n',
    })
    const wide = await execute('test', {}, f.ws.root)
    const data = z.looseObject({ shards: z.number(), scratch: z.string() }).parse(wide.data)
    expect(data).toMatchObject({ ...passedTests(22), shards: 2 })
    const holding = readdirSync(data.scratch).filter((entry) =>
      existsSync(join(data.scratch, entry, 'probe.txt')),
    )
    expect(holding).toHaveLength(2)
  },
  testLimitMs,
)

/**
 * How many shards a merged run's `problem` names as stopped, and as never started.
 * @param problem - The problem.
 * @returns How many shards a merged run's `problem` names as stopped, and as never started.
 */
function shardEnds(problem: string): { stopped: number; unstarted: number } {
  const [failed = '', stopped = ''] = problem.split('; stopped when it failed: ')
  return {
    stopped: [...stopped.matchAll(/shard \d of/gu)].length,
    unstarted: [...failed.matchAll(/could not start/gu)].length,
  }
}

/**
 * The gated test files (fake-engine.ts) that have reached their gate, once at least `count` have.
 * @param root - The root folder.
 * @param count - The count.
 * @returns The gated test files.
 */
function gatesReached(root: string, count: number): Promise<string[]> {
  const gates = join(root, '.tmp/gut-gates')
  // The gated files reach their gates as their engines start, which the test's own timeout bounds.
  return until(() => {
    const reached = existsSync(gates)
      ? readdirSync(gates)
          .filter((entry) => entry.endsWith('.reached'))
          .map((entry) => entry.slice(0, -'.reached'.length))
      : []
    return reached.length >= count && reached
  })
}

inIsolation(
  'a shard the busy machine never starts fails the run as the machine, with its siblings’ verdicts',
  async () => {
    // Each shard plays 9 files, then a gated one. With one slot free, the first shard to start
    // passes its gate, and once the next stands at its own, the third asks for the slot it holds
    // and is refused at once.
    const gated = Object.fromEntries(
      Array.from({ length: 3 }, (_, i) => [`tests/z${i}_gated_test.gd`, 'extends GutTest\n']),
    )
    const f = wideRun(27, 3, gated)
    ownEnv()['ENGINE_RUNTIME_SLOTS'] = '3'
    admission.refused = {
      refuses: (log) => log.endsWith('gut-3.log'),
      ready: async () => {
        const [first = ''] = await gatesReached(f.ws.root, 1)
        writeFileSync(join(f.ws.root, '.tmp/gut-gates', `${first}.open`), '')
        await gatesReached(f.ws.root, 2)
      },
    }
    const holder = await holdSlots(f.ws, 2, 'verify')
    let wide: Awaited<ReturnType<typeof execute>>
    try {
      wide = await execute('test', {}, f.ws.root)
    } finally {
      await holder.release()
    }
    expect(wide.error).toMatchObject({ code: 'RESOURCE_BUSY', retryable: true })
    const details = defined(wide.error).details
    const { run } = z
      .looseObject({
        run: z.looseObject({ problem: z.string(), log: z.string(), junit: z.string() }),
      })
      .parse(details)
    expect(run.problem).toMatch(/shard \d of 3 \(10 files\): could not start: RESOURCE_BUSY/u)
    // Every file of a shard that finished passed, and so did the 9 the stopped one had printed.
    const { stopped, unstarted } = shardEnds(run.problem)
    expect(stopped).toBe(1)
    expect(caseNames(details, true).length).toBeGreaterThanOrEqual(
      (3 - stopped - unstarted) * 10 + 9,
    )
    expect(caseNames(details, false)).toEqual(['exit'])
    expect(readFileSync(run.log, 'utf8')).toContain('==== shard 3 of 3 (10 files)')
    expect(existsSync(run.junit)).toBe(true)
    // merge reads it as the machine's, to run again, not as the branch's tests failing.
    expect(mergeFailure(defined(wide.error))).toMatchObject({
      code: 'RESOURCE_BUSY',
      retryable: true,
      details: { state: 'gate-busy' },
    })
  },
  testLimitMs,
)

inIsolation(
  'a failed shard ends the run while its sibling is still queued for a slot',
  async () => {
    // Each shard holds a gated file, then one that leaks at exit, which fails it as a whole.
    const f = wideRun(20, 2, {
      'tests/z0_gated_test.gd': 'extends GutTest\n',
      'tests/z1_gated_test.gd': 'extends GutTest\n',
      'tests/z2_leak_test.gd': 'extends GutTest\n',
      'tests/z3_leak_test.gd': 'extends GutTest\n',
    })
    ownEnv()['ENGINE_RUNTIME_SLOTS'] = '2'
    ownEnv()['ENGINE_RUNTIME_SLOT_WAIT'] = 'Infinity'
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    const holder = await holdSlots(f.ws, 1, 'verify')
    const wide = execute('test', {}, f.ws.root)
    const [playing = ''] = await gatesReached(f.ws.root, 1)
    await until(() => said.mock.calls.some(([line]) => String(line).includes('engine slots')))
    // The player's launch is granted at once, so the slot the failed shard gives back is taken.
    const player = { ...ownEnv(), ENGINE_RUNTIME_PLAYER: '1' }
    const taker = await holdSlots(f.ws, 1, 'play', player)
    let ended: Awaited<typeof wide>
    try {
      writeFileSync(join(f.ws.root, '.tmp/gut-gates', `${playing}.open`), '')
      ended = await wide
    } finally {
      await taker.release()
      await holder.release()
    }
    expect(ended.error?.code).toBe('TESTS_FAILED')
    const { problem } = z.looseObject({ problem: z.string() }).parse(defined(ended.error).details)
    expect(problem).toMatch(/^shard 1 of 2 .*; stopped when it failed: shard 2 of 2/u)
  },
  testLimitMs,
)

inIsolation(
  'a wide run none of whose shards can launch fails as the launch did',
  async () => {
    const f = wideRun(24, 2)
    f.write('.tmp/godot', '#!/bin/sh\necho 3.0.0.stable\n')
    const wide = await execute('test', {}, f.ws.root)
    expect(wide.error?.code).toBe('ENGINE_VERSION_UNSUPPORTED')
    expect(wide.error?.message).not.toContain('shard')
  },
  60_000,
)

inIsolation(
  'a wide run gives the engine it queued for back with its first shard, so the next plays in it',
  async () => {
    const f = wideRun(24, 2)
    ownEnv()['ENGINE_RUNTIME_SLOTS'] = '2'
    // Held until the run ends: only the first shard's slot can ever serve the second.
    const holder = await holdSlots(f.ws, 1, 'verify')
    try {
      const wide = await execute('test', {}, f.ws.root)
      expect(wide.data).toMatchObject({ ...passedTests(24), shards: 2 })
    } finally {
      await holder.release()
    }
  },
  testLimitMs,
)

inIsolation(
  'a wide run of one test function passes its name to every shard',
  async () => {
    const files = Object.fromEntries(
      Array.from({ length: 24 }, (_, i) => [
        `tests/f${String(i).padStart(2, '0')}_test.gd`,
        'extends GutTest\n\nfunc test_one():\n\tpass\n\nfunc test_two():\n\tpass\n',
      ]),
    )
    const f = wideRun(0, 2, files)
    const run = await execute('test', { test: 'test_one' }, f.ws.root)
    const data = z.looseObject({ shards: z.number(), junit: z.string() }).parse(run.data)
    expect(data).toMatchObject({ ...passedTests(24), shards: 2 })
    const junit = readFileSync(data.junit, 'utf8')
    expect(junit).toContain('name="test_one"')
    expect(junit).not.toContain('name="test_two"')
  },
  testLimitMs,
)
