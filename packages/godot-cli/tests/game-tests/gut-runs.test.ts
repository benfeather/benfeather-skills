// The test and test stress operations on the stand-in engine's GUT runs (fake-engine.ts).
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { git, memoryPool, poolStatus } from 'dev-runtime'
import { afterEach, expect, it } from 'vitest'

import { engineMemory } from '../../src/core/engine-limits.ts'
import { execute } from '../../src/core/operations.ts'
import { stacksHeading } from '../../src/game-tests/run.ts'
import '../../src/registry.ts'
import { fakeEngine, loggedEngine } from '../support/fake-engine.ts'
import { isolation, useFixtures, defined } from '../support/fixtures.ts'

const setup = useFixtures()
afterEach(() => {
  delete process.env['GODOT']
  delete process.env['CHECK_TEST_LIMIT']
  delete process.env['GODOT_DEV_MEMORY_BUDGET_GB']
})
/** A fixture with the stand-in engine as GODOT. */
function withEngine(initial: Readonly<Record<string, string>>) {
  const f = setup({ 'project.godot': '[application]\n', ...initial })
  process.env['GODOT'] = fakeEngine(f.ws.root)
  return f
}

const gateTests = {
  'addons/gut/gut_cmdln.gd': 'extends SceneTree\n',
  'tests/hang_test.gd': 'extends GutTest\n',
  'tests/net/fine_test.gd': 'extends GutTest\n',
  'tests/clock/fail_test.gd': 'extends GutTest\n',
  'tests/net/broken_test.gd': 'extends GutTest\n',
}

it.skipIf(!isolation)(
  'stress reports each copy, its stacks and backtrace taken when it hangs',
  async () => {
    const f = withEngine(gateTests)
    const stress = await execute(
      'test stress',
      { name: 'hang', copies: 2, load: true, limit: 1 },
      f.ws.root,
    )
    expect(stress.error?.code).toBe('STRESS_FAILED')
    const copies = (
      defined(stress.error).details as {
        data: { timedOut: boolean; backtrace: boolean; stacks: boolean }
      }[]
    ).map((step) => step.data)
    expect(copies).toHaveLength(2)
    expect(copies).toMatchObject(
      Array.from({ length: 2 }, () => ({ timedOut: true, backtrace: true, stacks: true })),
    )
    const passing = await execute('test stress', { name: 'fine', copies: 3 }, f.ws.root)
    expect(passing.data).toMatchObject({ passed: 3 })
  },
  60_000,
)

it.skipIf(!isolation)(
  'runs the GUT tests under tests/, nested ones too, with a line and seconds each',
  async () => {
    const f = withEngine(gateTests)
    const named = await execute('test', { names: ['fine'] }, f.ws.root)
    expect(named.data).toMatchObject({
      passed: 1,
      tests: ['fine_test: 2 of 2 passed (0.5 s)'],
    })
    expect(readFileSync((named.data as { junit: string }).junit, 'utf8')).toContain('test_one')
    // With no names, every *_test.gd under tests/, in the order of their paths.
    const g = withEngine({
      'addons/gut/gut_cmdln.gd': 'extends SceneTree\n',
      'tests/net/fine_test.gd': 'extends GutTest\n',
      'tests/clock/tick_test.gd': 'extends GutTest\n',
      'tests/scenarios/drive.gd': 'extends SceneTree\n',
    })
    const every = await execute('test', {}, g.ws.root)
    expect((every.data as { tests: string[] }).tests).toEqual([
      'tick_test: 2 of 2 passed (0.5 s)',
      'fine_test: 2 of 2 passed (0.5 s)',
    ])
  },
  60_000,
)

it.skipIf(!isolation)(
  'runs every test under a folder named under tests/, and refuses a name no test matches',
  async () => {
    const f = withEngine({
      'addons/gut/gut_cmdln.gd': 'extends SceneTree\n',
      'tests/net/fine_test.gd': 'extends GutTest\n',
      'tests/net/lobby/host_test.gd': 'extends GutTest\n',
      'tests/clock/tick_test.gd': 'extends GutTest\n',
      'tests/scenarios/drive.gd': 'extends SceneTree\n',
    })
    const folder = await execute('test', { names: ['tests/net/', 'fine'] }, f.ws.root)
    expect((folder.data as { tests: string[] }).tests).toEqual([
      'fine_test: 2 of 2 passed (0.5 s)',
      'host_test: 2 of 2 passed (0.5 s)',
    ])
    for (const name of ['tests/scenarios', 'tests/entities/player/rig', 'rig']) {
      const none = await execute('test', { names: ['fine', name] }, f.ws.root)
      expect(none.error?.code).toBe('NO_TESTS')
      expect(none.error?.message).toContain(`${name} matches no *_test.gd under tests/`)
    }
  },
  60_000,
)

it.skipIf(!isolation)(
  "a configured tests.command gets the names as given, which GUT's selection doesn't check",
  async () => {
    const f = withEngine({})
    const tests = { command: ['echo', 'names:', '{names}'] }
    f.write('godot-dev.json', JSON.stringify({ version: 1, devShell: 'none', tests }))
    const run = await execute('test', { names: ['tests/net', 'rig'] }, f.ws.root)
    expect(readFileSync((run.data as { log: string }).log, 'utf8')).toContain(
      'names: tests/net rig',
    )
  },
  60_000,
)

it.skipIf(!isolation)(
  'a configured tests.command runs inside one headless claim, given back once it ends',
  async () => {
    const f = withEngine({})
    process.env['GODOT_DEV_MEMORY_BUDGET_GB'] = '64'
    const holders = join(memoryPool().directory, 'holders')
    const show = `grep -ho '"slots": [0-9]*' "${holders}/$GODOT_DEV_MEMORY_HELD.json"`
    const tests = { command: ['sh', '-c', show] }
    f.write('godot-dev.json', JSON.stringify({ version: 1, devShell: 'none', tests }))
    const run = await execute('test', {}, f.ws.root)
    const claim = defined(engineMemory(f.ws)).claimBytes
    expect(readFileSync((run.data as { log: string }).log, 'utf8')).toContain(
      `"slots": ${String(claim)}`,
    )
    expect(poolStatus(memoryPool()).held).toBe(0)
  },
  60_000,
)

it.skipIf(!isolation)(
  "a failed assertion fails test with the test's name and assertion, as does a test GUT can't load",
  async () => {
    const f = withEngine(gateTests)
    const result = await execute('test', { names: ['fail', 'broken', 'fine'] }, f.ws.root)
    expect(result.error?.code).toBe('TESTS_FAILED')
    expect(result.error?.message).toContain(
      'fail_test.test_breaks: [2] expected to equal [3]: on purpose at line 9',
    )
    expect(result.error?.message).toContain(
      'broken_test: GUT ran none of its tests: SCRIPT ERROR: Parse Error: broken',
    )
    const details = defined(result.error).details as { failed: { test: string }[]; passed: number }
    expect(details.failed.map((r) => r.test)).toEqual([
      'tests/clock/fail_test.gd',
      'tests/net/broken_test.gd',
    ])
    expect(details.passed).toBe(1)
  },
  60_000,
)

it.skipIf(!isolation)(
  'a leak at exit fails test, and a test needs GUT in addons/gut',
  async () => {
    const f = withEngine({ ...gateTests, 'tests/leak_test.gd': 'extends GutTest\n' })
    const leak = await execute('test', { names: ['leak'] }, f.ws.root)
    expect(leak.error?.code).toBe('TESTS_FAILED')
    expect(leak.error?.message).toContain('ERROR: 1 resources still in use at exit.')
    rmSync(join(f.ws.root, 'addons/gut'), { recursive: true })
    const missing = await execute('test', { names: ['fine'] }, f.ws.root)
    expect(missing.error?.code).toBe('GUT_MISSING')
  },
  60_000,
)

// gdb's stacks are there only when the dev shell has gdb.
const gdbStacks = Bun.which('gdb') === null ? /^/u : /^Thread 1 .*\n#0 /mu

it.skipIf(!isolation)(
  'a hung test run keeps its log, stacks and all, beyond the job',
  async () => {
    const f = withEngine({ ...gateTests, 'tests/clock/early_test.gd': 'extends GutTest\n' })
    process.env['CHECK_TEST_LIMIT'] = '1'
    const tests = await execute('test', { names: ['early', 'hang', 'fine'] }, f.ws.root)
    expect(tests.error?.code).toBe('TESTS_FAILED')
    // The cap names itself and where GUT was, and the file GUT finished keeps its passes.
    expect(tests.error?.message).toContain("reached the run's cap of 1 s")
    expect(tests.error?.message).toContain("in hang_test's before_all")
    expect(tests.error?.message).toContain('not an engine crash')
    expect(tests.error?.message).toContain("hang_test: stopped by the run's cap")
    expect(tests.error?.message).toContain("fine_test: not reached before the run's cap")
    expect(tests.error?.details).toMatchObject({ passed: 1 })
    const kept = readdirSync(join(f.ws.state, 'timeouts'))
    expect(kept).toHaveLength(1)
    expect(tests.error?.message).toContain(join(f.ws.state, 'timeouts', defined(kept[0])))
    const log = readFileSync(join(f.ws.state, 'timeouts', defined(kept[0])), 'utf8')
    expect(log).toContain('Dumping the backtrace')
    // The stacks were taken while it hung: its threads from /proc, and gdb's stacks when the dev
    // shell has it. The hung script waits on its sleep.
    expect(log).toContain(stacksHeading)
    expect(log).toMatch(/Threads:\n {2}\d+ \S+ state=S/u)
    expect(log).toMatch(gdbStacks)
    expect(existsSync(join(f.ws.state, 'jobs', defined(tests.jobId)))).toBe(true)
  },
  60_000,
)

it.skipIf(!isolation)(
  "--since runs the tests a clean checkout's commits reach, which --changed misses",
  async () => {
    const f = withEngine({
      'addons/gut/gut_cmdln.gd': 'extends SceneTree\n',
      'game/net.gd': 'extends Node\n',
      'tests/net/fine_test.gd': 'extends GutTest\nconst N := preload("res://game/net.gd")\n',
      'tests/clock/tick_test.gd': 'extends GutTest\n',
    })
    const base = git(f.ws.root, ['rev-parse', 'HEAD'])
    f.write('game/net.gd', 'extends Node\nvar peers := 0\n')
    git(f.ws.root, ['commit', '-qam', 'peers'])
    const changed = await execute('test', { changed: true }, f.ws.root)
    expect(changed.data).toMatchObject({ passed: 0 })
    const since = await execute('test', { since: base }, f.ws.root)
    expect(since.data).toMatchObject({ passed: 1 })
    expect((since.data as { tests: string[] }).tests.join('\n')).toContain('fine_test')
  },
  60_000,
)

it.skipIf(!isolation)(
  'a plain test run twice on the same tree plays its tests twice, reusing no pass',
  async () => {
    const f = setup({
      'project.godot': '[application]\n',
      'addons/gut/gut_cmdln.gd': 'extends SceneTree\n',
      'tests/net/fine_test.gd': 'extends GutTest\n',
    })
    const engine = loggedEngine(f.ws.root)
    process.env['GODOT'] = engine.path
    for (let run = 0; run < 2; run++)
      expect((await execute('test', {}, f.ws.root)).data).toMatchObject({ passed: 1 })
    expect(engine.gutRuns()).toHaveLength(2)
  },
  60_000,
)

it.skipIf(!isolation)(
  "keeps a test's print() in the log, returns the lines grep matches, and keeps its res://.tmp scratch in the job",
  async () => {
    const f = withEngine({
      ...gateTests,
      'tests/scratch_test.gd': 'extends GutTest\n',
    })
    const run = await execute('test', { names: ['scratch'], grep: '^PROBE' }, f.ws.root)
    const data = run.data as { log: string; lines: string[]; linesCut: number; scratch: string }
    expect(readFileSync(data.log, 'utf8')).toContain('PROBE: printed by the test')
    expect(data).toMatchObject({ lines: ['PROBE: printed by the test'], linesCut: 0 })
    // The private project goes with the run; its res://.tmp/ was the job's scratch/, which stays.
    expect(data.scratch).toBe(join(f.ws.state, 'jobs', defined(run.jobId), 'scratch'))
    expect(readFileSync(join(data.scratch, 'probe.txt'), 'utf8')).toBe('probe\n')
    const failing = await execute('test', { names: ['scratch', 'fail'], grep: 'PROBE' }, f.ws.root)
    expect(failing.error?.message).toContain(
      'Lines matching /PROBE/:\n  PROBE: printed by the test',
    )
    expect(failing.error?.details).toMatchObject({ lines: ['PROBE: printed by the test'] })
    // A run that wrote no scratch names none.
    const plain = await execute('test', { names: ['fine'] }, f.ws.root)
    expect(plain.data).not.toHaveProperty('scratch')
    expect(plain.data).not.toHaveProperty('lines')
  },
  60_000,
)

/** A fixture of `count` passing test files and `extra` ones, sharded at most `shards` ways. */
function wideRun(count: number, shards: number, extra: Readonly<Record<string, string>> = {}) {
  const files = Object.fromEntries(
    Array.from({ length: count }, (_, i) => [`tests/p${String(i).padStart(2, '0')}_test.gd`, 'extends GutTest\n']),
  )
  const f = withEngine({ 'addons/gut/gut_cmdln.gd': 'extends SceneTree\n', ...files, ...extra })
  f.write('godot-dev.json', JSON.stringify({ version: 1, devShell: 'none', tests: { shards } }))
  process.env['GODOT_DEV_SLOTS'] = '4'
  return f
}

it.skipIf(!isolation)(
  'splits a wide run into shards played at once and merges them into one result',
  async () => {
    const f = wideRun(24, 2)
    try {
      const wide = await execute('test', { grep: 'p23_test' }, f.ws.root)
      const data = wide.data as { passed: number; shards: number; log: string; junit: string; lines: string[] }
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
    } finally {
      delete process.env['GODOT_DEV_SLOTS']
    }
  },
  60_000,
)

it.skipIf(!isolation)(
  'a hang in one shard fails the run naming the shard, and the other shard keeps its verdicts',
  async () => {
    const f = wideRun(21, 2, { 'tests/hang_test.gd': 'extends GutTest\n' })
    process.env['CHECK_TEST_LIMIT'] = '2'
    try {
      const wide = await execute('test', {}, f.ws.root)
      expect(wide.error?.code).toBe('TESTS_FAILED')
      const details = defined(wide.error).details as { passed: number; problem: string; failed: { test: string }[] }
      expect(details.problem).toMatch(/^shard \d of 2 \(11 files\): it reached the run's cap of 2 s/u)
      expect(details.failed.map((r) => r.test)).toContain('tests/hang_test.gd')
      expect(details.passed).toBeGreaterThanOrEqual(11)
      // A run with a problem keeps no seconds.
      expect(existsSync(join(f.ws.root, '.tmp/godot-dev/gut-times.jsonl'))).toBe(false)
    } finally {
      delete process.env['GODOT_DEV_SLOTS']
    }
  },
  60_000,
)
