// The test operation on the stand-in engine's GUT runs (fake-engine.ts).
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

import { git, ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, expect } from 'vitest'
import { z } from 'zod'

import { execute } from '../../src/core/operations.ts'
import { renderResult } from '../../src/core/render.ts'
import { stacksHeading } from '../../src/game-tests/run.ts'
import { loadOperations } from '../../src/registry.ts'
import { fakeEngine, loggedEngine } from '../support/fake-engine.ts'
import { defined, inNamespace, useFixtures } from '../support/fixtures.ts'
import { caseNames, passedTests } from '../support/gut-run.ts'

await loadOperations()

const setup = useFixtures()
const path = ownEnv()['PATH']
afterEach(() => {
  ownEnv()['PATH'] = path
  delete ownEnv()['GODOT']
  delete ownEnv()['CHECK_TEST_LIMIT']
  delete ownEnv()['ENGINE_RUNTIME_MEMORY_BUDGET_GB']
})
/**
 * A fixture with the stand-in engine as GODOT.
 * @param initial - The initial.
 * @returns A fixture with the stand-in engine as GODOT.
 */
function withEngine(initial: Readonly<Record<string, string>>) {
  const f = setup({ 'project.godot': '[application]\n', ...initial })
  ownEnv()['GODOT'] = fakeEngine(f.ws.root)
  return f
}

const gateTests = {
  'addons/gut/gut_cmdln.gd': 'extends SceneTree\n',
  'tests/hang_test.gd': 'extends GutTest\n',
  'tests/net/fine_test.gd': 'extends GutTest\n',
  'tests/clock/fail_test.gd': 'extends GutTest\n',
  'tests/net/broken_test.gd': 'extends GutTest\n',
}

inNamespace(
  'runs the GUT tests under tests/, nested ones too, with a line and seconds each',
  async () => {
    const f = withEngine(gateTests)
    const named = await execute('test', { names: ['fine'] }, f.ws.root)
    expect(named.data).toMatchObject({
      ...passedTests(1),
      cases: [{ name: 'fine_test', ok: true, seconds: 0.5 }],
    })
    expect(
      readFileSync(z.looseObject({ junit: z.string() }).parse(named.data).junit, 'utf8'),
    ).toContain('test_one')
    // A pass names its job and the log holding the tests' print() lines.
    const text = renderResult(named, f.ws.root)
    expect(text).toContain(`job: ${defined(named.jobId)}`)
    expect(text).toMatch(/^log: \.tmp\/godot-cli\/jobs\/.+\/gut\.log$/mu)
    // With no names, every *_test.gd under tests/, in the order of their paths.
    const g = withEngine({
      'addons/gut/gut_cmdln.gd': 'extends SceneTree\n',
      'tests/net/fine_test.gd': 'extends GutTest\n',
      'tests/clock/tick_test.gd': 'extends GutTest\n',
      'tests/scenarios/drive.gd': 'extends SceneTree\n',
    })
    const every = await execute('test', {}, g.ws.root)
    expect(caseNames(every.data, true)).toEqual(['tick_test', 'fine_test'])
  },
  60_000,
)

inNamespace(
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
    expect(caseNames(folder.data, true)).toEqual(['fine_test', 'host_test'])
    for (const name of ['tests/scenarios', 'tests/entities/player/rig', 'rig']) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- one at a time: each ends before the next is looked at
      const none = await execute('test', { names: ['fine', name] }, f.ws.root)
      expect(none.error?.code).toBe('NO_TESTS')
      expect(none.error?.message).toContain(`${name} matches no *_test.gd under tests/`)
    }
  },
  60_000,
)

inNamespace(
  "a configured tests.command gets the names as given, which GUT's selection doesn't check",
  async () => {
    const f = withEngine({})
    const tests = { command: ['echo', 'names:', '{names}'] }
    f.write('godot-cli.json', JSON.stringify({ version: 1, devShell: 'none', tests }))
    const run = await execute('test', { names: ['tests/net', 'rig'] }, f.ws.root)
    expect(readFileSync(z.looseObject({ log: z.string() }).parse(run.data).log, 'utf8')).toContain(
      'names: tests/net rig',
    )
  },
  60_000,
)

inNamespace(
  'a test run imports a stale class cache first and says so, through GUT or tests.command',
  async () => {
    const f = withEngine({ ...gateTests, 'game/thing.gd': 'class_name Thing\nextends Node\n' })
    const gut = await execute('test', { names: ['fine'] }, f.ws.root)
    expect(gut.data).toMatchObject({ importCache: { imported: true, classes: ['Thing'] } })
    const g = withEngine({ 'game/thing.gd': 'class_name Thing\nextends Node\n' })
    const tests = { command: ['true'] }
    g.write('godot-cli.json', JSON.stringify({ version: 1, devShell: 'none', tests }))
    const command = await execute('test', {}, g.ws.root)
    expect(command.data).toMatchObject({ importCache: { imported: true } })
  },
  60_000,
)

inNamespace(
  'a project with no tests fails a run of every test, and a change in it runs none',
  async () => {
    const f = withEngine({
      'addons/gut/gut_cmdln.gd': 'extends SceneTree\n',
      'game/net.gd': 'extends Node\n',
    })
    const every = await execute('test', {}, f.ws.root)
    expect(every.error?.code).toBe('NO_TESTS')
    expect(every.error?.message).toContain('There are no _test.gd GUT tests under tests/')
    f.write('game/net.gd', 'extends Node\nvar peers := 0\n')
    const changed = await execute('test', { changed: true }, f.ws.root)
    expect(changed.data).toMatchObject({ verdict: { outcome: 'nothing ran' } })
    expect(JSON.stringify(changed.data)).toContain('no _test.gd GUT tests under tests/')
  },
  60_000,
)

inNamespace(
  "a configured tests.command's result says when its claim took the machine's whole engine memory budget (#213)",
  async () => {
    const f = withEngine({})
    ownEnv()['ENGINE_RUNTIME_MEMORY_BUDGET_GB'] = '0.5'
    const tests = { command: ['true'] }
    f.write('godot-cli.json', JSON.stringify({ version: 1, devShell: 'none', tests }))
    const run = await execute('test', {}, f.ws.root)
    expect(run.error).toBeNull()
    expect(run.data).toMatchObject({
      note: expect.stringMatching(/more than the pool/u) as unknown,
    })
  },
  60_000,
)

inNamespace(
  "a configured tests.command that fails says in its failure when its claim took the machine's whole engine memory budget (#291)",
  async () => {
    const f = withEngine({})
    ownEnv()['ENGINE_RUNTIME_MEMORY_BUDGET_GB'] = '0.5'
    const tests = { command: ['false'] }
    f.write('godot-cli.json', JSON.stringify({ version: 1, devShell: 'none', tests }))
    const run = await execute('test', {}, f.ws.root)
    expect(run.error?.code).toBe('PROCESS_FAILED')
    expect(renderResult(run, f.ws.root)).toMatch(/more than the pool/u)
  },
  60_000,
)

inNamespace(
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
    const details = defined(result.error).details
    expect(caseNames(details, false)).toEqual(['fail_test', 'broken_test'])
    expect(caseNames(details, true)).toEqual(['fine_test'])
  },
  60_000,
)

inNamespace(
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

/**
 * The stand-in gdb's folder: it prints a main thread's stack, as gdb attached to a hung run does.
 * @param root - The root folder.
 * @returns The stand-in gdb's folder.
 */
function fakeGdb(root: string): string {
  const bin = join(root, '.tmp/gdb-bin')
  mkdirSync(bin, { recursive: true })
  writeFileSync(
    join(bin, 'gdb'),
    '#!/bin/sh\necho "Thread 1 (LWP $4):"\necho "#0 wait_for_child ()"\n',
  )
  chmodSync(join(bin, 'gdb'), 0o755)
  return bin
}

inNamespace(
  'a hung test run keeps its log, stacks and all, beyond the job, and the newest 20 such logs',
  async () => {
    const f = withEngine({ ...gateTests, 'tests/clock/early_test.gd': 'extends GutTest\n' })
    const timeouts = join(f.ws.state, 'timeouts')
    mkdirSync(timeouts, { recursive: true })
    for (let i = 0; i < 20; i++) {
      writeFileSync(join(timeouts, `old-${i}.log`), '')
      utimesSync(join(timeouts, `old-${i}.log`), i + 1, i + 1)
    }
    ownEnv()['CHECK_TEST_LIMIT'] = '1'
    ownEnv()['PATH'] = `${fakeGdb(f.ws.root)}:${path}`
    const tests = await execute('test', { names: ['early', 'hang', 'fine'] }, f.ws.root)
    expect(tests.error?.code).toBe('TESTS_FAILED')
    // The cap names itself and where GUT was, and the file GUT finished keeps its passes.
    expect(tests.error?.message).toContain("reached the run's cap of 1 s")
    expect(tests.error?.message).toContain("in hang_test's before_all")
    expect(tests.error?.message).toContain('not an engine crash')
    expect(tests.error?.message).toContain("hang_test: stopped by the run's cap")
    expect(tests.error?.message).toContain("fine_test: not reached before the run's cap")
    expect(caseNames(tests.error?.details, true)).toEqual(['early_test'])
    expect(JSON.stringify(tests.error)).toContain('Main thread when it hung:\\nThread 1 ')
    const kept = readdirSync(timeouts)
    expect(kept).toHaveLength(20)
    expect(kept).not.toContain('old-0.log')
    const hungLog = defined(kept.find((name) => name.startsWith('hang_test-')))
    expect(tests.error?.message).toContain(join(timeouts, hungLog))
    const log = readFileSync(join(timeouts, hungLog), 'utf8')
    expect(log).toContain('Dumping the backtrace')
    // The stacks were taken while it hung: its threads from /proc, and gdb's stacks. The hung
    // script waits on its sleep.
    expect(log).toContain(stacksHeading)
    expect(log).toMatch(/Threads:\n {2}\d+ \S+ state=S/u)
    expect(log).toMatch(/^Thread 1 .*\n#0 /mu)
    expect(existsSync(join(f.ws.state, 'jobs', defined(tests.jobId)))).toBe(true)
  },
  60_000,
)

inNamespace('a run that hangs before GUT names a test file says it hung between them', async () => {
  const f = withEngine({ ...gateTests, 'tests/stall_test.gd': 'extends GutTest\n' })
  ownEnv()['CHECK_TEST_LIMIT'] = '0.3'
  const tests = await execute('test', { names: ['stall'] }, f.ws.root)
  expect(tests.error?.message).toContain('between test files')
  expect(readdirSync(join(f.ws.state, 'timeouts'))).toEqual([expect.stringMatching(/^tests-/u)])
})

inNamespace(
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
    // A change that reaches no test runs none, and stands saying why.
    expect(changed.data).toMatchObject({ verdict: { outcome: 'nothing ran' } })
    const since = await execute('test', { since: base }, f.ws.root)
    expect(since.data).toMatchObject(passedTests(1))
    expect(caseNames(since.data, true)).toEqual(['fine_test'])
  },
  60_000,
)

inNamespace(
  'a plain test run twice on the same tree plays its tests twice, reusing no pass',
  async () => {
    const f = setup({
      'project.godot': '[application]\n',
      'addons/gut/gut_cmdln.gd': 'extends SceneTree\n',
      'tests/net/fine_test.gd': 'extends GutTest\n',
    })
    const engine = loggedEngine(f.ws.root)
    ownEnv()['GODOT'] = engine.path
    for (let run = 0; run < 2; run++)
      // oxlint-disable-next-line eslint/no-await-in-loop -- one at a time: each ends before the next is looked at
      expect((await execute('test', {}, f.ws.root)).data).toMatchObject(passedTests(1))
    expect(engine.gutRuns()).toHaveLength(2)
  },
  60_000,
)

inNamespace(
  "keeps a test's print() in the log, returns the lines grep matches, and keeps its res://.tmp scratch in the job",
  async () => {
    const f = withEngine({
      ...gateTests,
      'tests/scratch_test.gd': 'extends GutTest\n',
    })
    const run = await execute('test', { names: ['scratch'], grep: '^PROBE' }, f.ws.root)
    const data = z
      .looseObject({
        log: z.string(),
        lines: z.array(z.string()),
        linesCut: z.number(),
        scratch: z.string(),
      })
      .parse(run.data)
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
