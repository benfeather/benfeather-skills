// A GUT run that hangs: the run's cap stops it, and its log keeps the hung process's stacks.
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

import { ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, expect } from 'vitest'

import { stacksHeading } from '../../src/game-tests/run.ts'
import { fakeEngine } from '../support/fake-engine.ts'
import { defined, inIsolation, likeLinux, useFixtures, testLimitMs } from '../support/fixtures.ts'
import { caseNames, gateTests } from '../support/gut-run.ts'
import { execute } from '../support/in-process.ts'
import { hostPlatform } from '../support/like-linux.ts'

const setup = useFixtures()
const path = ownEnv()['PATH']
afterEach(() => {
  ownEnv()['PATH'] = path
  delete ownEnv()['GODOT']
  delete ownEnv()['CHECK_TEST_LIMIT']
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

likeLinux(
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
    ownEnv()['PATH'] = `${fakeGdb(f.ws.root)}:${ownEnv()['PATH'] ?? ''}`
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
    // The stacks were taken while it hung: its threads from /proc, where there is one, and gdb's
    // stacks. The hung script waits on its sleep.
    expect(log).toContain(stacksHeading)
    expect(log).toMatch(hostPlatform === 'linux' ? /Threads:\n {2}\d+ \S+ state=S/u : /Threads:\n/u)
    expect(log).toMatch(/^Thread 1 .*\n#0 /mu)
    expect(existsSync(join(f.ws.state, 'jobs', defined(tests.jobId)))).toBe(true)
  },
  testLimitMs,
)

inIsolation('a run that hangs before GUT names a test file says it hung between them', async () => {
  const f = withEngine({ ...gateTests, 'tests/stall_test.gd': 'extends GutTest\n' })
  ownEnv()['CHECK_TEST_LIMIT'] = '0.3'
  const tests = await execute('test', { names: ['stall'] }, f.ws.root)
  expect(tests.error?.message).toContain('between test files')
  expect(readdirSync(join(f.ws.state, 'timeouts'))).toEqual([expect.stringMatching(/^tests-/u)])
})
