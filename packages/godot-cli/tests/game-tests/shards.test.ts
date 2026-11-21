// A wide GUT run's shards: their count, their files balanced by history, and their runs merged.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { gutTimes, gutTimesFile, recordGutTimes } from '../../src/game-tests/gut-times.ts'
import { mergeJunit, parseJunit, type GateTestResult } from '../../src/game-tests/junit.ts'
import type { GutRun } from '../../src/game-tests/run.ts'
import { mergeRuns, partition, shardCount } from '../../src/game-tests/shards.ts'

const room = { most: 4, fewest: 10, freeSlots: 8, freeClaims: 8 }

/** The seconds each shard is expected to take. */
const loads = (shards: readonly (readonly string[])[], times: ReadonlyMap<string, number>) =>
  shards.map((shard) => shard.reduce((sum, test) => sum + (times.get(test) ?? 0), 0))

describe('shardCount', () => {
  it('keeps a small run in one process and a wide one under every bound', () => {
    expect(shardCount(1, room)).toBe(1)
    expect(shardCount(19, room)).toBe(1)
    expect(shardCount(20, room)).toBe(2)
    expect(shardCount(205, room)).toBe(4)
    expect(shardCount(205, { ...room, freeSlots: 3 })).toBe(3)
    expect(shardCount(205, { ...room, freeClaims: 2 })).toBe(2)
    expect(shardCount(205, { ...room, freeSlots: 0 })).toBe(1)
    expect(shardCount(205, { ...room, freeClaims: undefined })).toBe(4)
    expect(shardCount(205, { ...room, most: 1 })).toBe(1)
  })
})

describe('partition', () => {
  it('balances the shards by each file’s seconds and keeps the run’s order in each', () => {
    const tests = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
    const times = new Map([
      ['a', 1],
      ['b', 25],
      ['c', 2],
      ['d', 12],
      ['e', 12],
      ['f', 1],
      ['g', 1],
      ['h', 2],
    ])
    const shards = partition(tests, times, 2)
    expect(shards).toHaveLength(2)
    expect(shards.flat().toSorted((a, b) => a.localeCompare(b))).toEqual(tests)
    for (const shard of shards) expect(shard).toEqual(tests.filter((t) => shard.includes(t)))
    const [one = 0, two = 0] = loads(shards, times)
    expect(Math.abs(one - two)).toBeLessThanOrEqual(2)
    expect(shards.find((shard) => shard.includes('b'))).not.toContain('d')
  })

  it('weighs a file with no history the median of those with one', () => {
    // Known: 10, 2 and 2, median 2; the unknown x and y weigh 2 each, so they go beside 2 and 2.
    const times = new Map([
      ['big', 10],
      ['p', 2],
      ['q', 2],
    ])
    const shards = partition(['big', 'p', 'q', 'x', 'y'], times, 2)
    expect(shards).toEqual([['big'], ['p', 'q', 'x', 'y']])
    // With no history at all, every file weighs the same and the shards split by count.
    const even = partition(['a', 'b', 'c', 'd', 'e'], new Map(), 2).map((s) => s.length)
    expect(even.toSorted((a, b) => a - b)).toEqual([2, 3])
  })

  it('drops the shards left empty', () => {
    expect(partition(['a'], new Map(), 3)).toEqual([['a']])
  })
})

/** A file's verdict: passed, or failed with one failure. */
function verdict(test: string, ok = true): GateTestResult {
  return { test, ok, ran: 2, passed: ok ? 2 : 1, seconds: 0.5, failures: ok ? [] : [`${test}: x`] }
}

/** A shard's run of `tests`, every one passing unless changed. */
function run(tests: readonly string[], changes: Partial<GutRun> = {}): GutRun {
  return {
    results: tests.map((test) => verdict(test)),
    problem: undefined,
    exitCode: 0,
    timedOut: false,
    seconds: 10,
    log: '/job/logs/gut-x.log',
    junit: '/job/logs/gut-x.junit.xml',
    hasBacktrace: false,
    hasStacks: false,
    ...changes,
  }
}

const outputs = { log: '/job/logs/gut.log', junit: '/job/logs/gut.junit.xml', seconds: 12 }

describe('mergeRuns', () => {
  it('merges passing shards into the one run, verdicts in the run’s order', () => {
    const merged = mergeRuns(
      ['a', 'b', 'c', 'd'],
      [
        { tests: ['b', 'd'], run: run(['b', 'd']) },
        { tests: ['a', 'c'], run: run(['a', 'c']) },
      ],
      outputs,
    )
    expect(merged.results.map((r) => r.test)).toEqual(['a', 'b', 'c', 'd'])
    expect(merged).toMatchObject({ problem: undefined, exitCode: 0, timedOut: false, ...outputs })
  })

  it('keeps a failing file’s verdict and the exit it failed with', () => {
    const merged = mergeRuns(
      ['a', 'b'],
      [
        { tests: ['a'], run: run(['a']) },
        { tests: ['b'], run: { ...run([]), results: [verdict('b', false)], exitCode: 1 } },
      ],
      outputs,
    )
    expect(merged.results.filter((r) => !r.ok).map((r) => r.test)).toEqual(['b'])
    expect(merged).toMatchObject({ problem: undefined, exitCode: 1 })
  })

  it('fails the whole run on a hang in one shard, naming the shard', () => {
    const hung = run(['c'], {
      problem: "it reached the run's cap of 60 s",
      exitCode: 139,
      timedOut: true,
      hasBacktrace: true,
      hasStacks: true,
      backtrace: 'Main thread when it hung',
      kept: '/state/timeouts/c.log',
    })
    const merged = mergeRuns(
      ['a', 'b', 'c'],
      [
        { tests: ['a', 'b'], run: run(['a', 'b']) },
        { tests: ['c'], run: hung },
      ],
      outputs,
    )
    expect(merged.problem).toBe("shard 2 of 2 (1 files): it reached the run's cap of 60 s")
    expect(merged.backtrace).toBe('shard 2 of 2 (1 files): Main thread when it hung')
    expect(merged).toMatchObject({
      timedOut: true,
      exitCode: 139,
      hasStacks: true,
      kept: '/state/timeouts/c.log',
    })
    expect(merged.results.filter((r) => r.ok)).toHaveLength(3)
  })
})

describe('mergeJunit', () => {
  it('holds every report’s suites under one testsuites with their sums', () => {
    const report = (name: string, failures: number) =>
      `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites name="GutTests" failures="${failures}" tests="2" >\n  <testsuite name="${name}" tests="2" failures="${failures}" skipped="0" time="1" >\n      <testcase name="test_one" status="pass" time="0.5" >\n      </testcase>\n  </testsuite>\n</testsuites>`
    const merged = mergeJunit([report('tests/a_test.gd', 0), '', report('tests/b_test.gd', 1)])
    expect(merged).toContain('failures="1" tests="4"')
    expect([...parseJunit(merged).keys()]).toEqual(['tests/a_test.gd', 'tests/b_test.gd'])
  })
})

describe('gut times', () => {
  it('keeps each file’s median of its last five plays, skipping torn lines and unrun files', () => {
    const ws = { mainRoot: mkdtempSync(join(tmpdir(), 'gut-times-')) }
    expect(gutTimes(ws).size).toBe(0)
    for (const seconds of [100, 1, 2, 3, 4, 5])
      recordGutTimes(ws, [
        { ...verdict('tests/a_test.gd'), seconds },
        { ...verdict('tests/none_test.gd'), ran: 0 },
      ])
    writeFileSync(gutTimesFile(ws), `${readFileSync(gutTimesFile(ws), 'utf8')}{"test": torn\n`)
    expect(gutTimes(ws)).toEqual(new Map([['tests/a_test.gd', 3]]))
  })
})
