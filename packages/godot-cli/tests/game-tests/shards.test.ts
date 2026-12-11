// A wide GUT run's shards: their count, their files balanced by history, and their runs merged.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { gutTimes, gutTimesFile, recordGutTimes } from '../../src/game-tests/gut-times.ts'
import { mergeJunit, parseJunit } from '../../src/game-tests/junit.ts'
import { mergeRuns, partition, shardCount } from '../../src/game-tests/shards.ts'
import { run, verdict } from '../support/gut-run.ts'

const room = { most: 4, fewest: 10, slots: 8, claims: 8 }

/**
 * The seconds each shard is expected to take.
 * @param shards - The shards.
 * @param times - The times.
 * @returns The seconds each shard is expected to take.
 */
const loads = (shards: readonly (readonly string[])[], times: ReadonlyMap<string, number>) =>
  shards.map((shard) => shard.reduce((sum, test) => sum + (times.get(test) ?? 0), 0))

describe('shardCount', () => {
  it('keeps a small run in one process and a wide one under every bound', () => {
    expect(shardCount(1, room)).toBe(1)
    expect(shardCount(19, room)).toBe(1)
    expect(shardCount(20, room)).toBe(2)
    expect(shardCount(205, room)).toBe(4)
    expect(shardCount(205, { ...room, slots: 3 })).toBe(3)
    expect(shardCount(205, { ...room, claims: 2 })).toBe(2)
    expect(shardCount(205, { ...room, slots: 0 })).toBe(1)
    expect(shardCount(205, { ...room, claims: undefined })).toBe(4)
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
    const shards = partition(tests, times, 2, 1)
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
    const shards = partition(['big', 'p', 'q', 'x', 'y'], times, 2, 1)
    expect(shards).toEqual([['big'], ['p', 'q', 'x', 'y']])
    // With no history at all, every file weighs the same and the shards split by count.
    const even = partition(['a', 'b', 'c', 'd', 'e'], new Map(), 2, 1).map((s) => s.length)
    expect(even.toSorted((a, b) => a - b)).toEqual([2, 3])
  })

  it('makes no more shards than the files fill to the fewest each', () => {
    expect(partition(['a'], new Map(), 3, 1)).toEqual([['a']])
    const tests = Array.from({ length: 15 }, (_, i) => `t${i}`)
    expect(partition(tests, new Map(), 2, 10)).toEqual([tests])
  })
})

describe('partition’s fewest files', () => {
  it('gives every shard at least the fewest files over many selections, balancing seconds within', () => {
    const random = seeded(231)
    for (let selection = 0; selection < 500; selection++) {
      const files = 20 + Math.floor(random() * 60)
      const tests = Array.from({ length: files }, (_, i) => `t${String(i).padStart(2, '0')}`)
      // Heavy-tailed seconds, as a real suite's: most files light, a few dominating.
      const times = new Map(tests.map((test) => [test, 0.1 + random() ** 4 * 60]))
      const count = Math.min(4, Math.floor(files / 10))
      const shards = partition(tests, times, count, 10)
      expect(shards).toHaveLength(count)
      for (const shard of shards) {
        expect(shard.length).toBeGreaterThanOrEqual(10)
        expect(shard).toEqual(tests.filter((test) => shard.includes(test)))
      }
      expect(shards.flat().toSorted((a, b) => a.localeCompare(b))).toEqual(tests)
    }
    // Within the minimum, seconds still decide: the one heavy file shares its shard with the
    // fewest light ones.
    const tests = Array.from({ length: 20 }, (_, i) => `t${String(i).padStart(2, '0')}`)
    const shards = partition(tests, new Map([['t00', 100]]), 2, 10)
    expect(shards.map((shard) => shard.length)).toEqual([10, 10])
  })
})

/**
 * A seeded pseudo-random source in [0, 1), so a failing selection reproduces.
 * @param seed - The seed.
 * @returns A seeded pseudo-random source in [0, 1), so a failing selection reproduces.
 */
function seeded(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2 ** 31
    return state / 2 ** 31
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
  it('keeps each file’s median of its last five plays, skipping invalid lines and unrun files', async () => {
    const ws = { mainRoot: mkdtempSync(join(tmpdir(), 'gut-times-')) }
    expect(gutTimes(ws).size).toBe(0)
    for (const seconds of [100, 1, 2, 3, 4, 5])
      // oxlint-disable-next-line eslint/no-await-in-loop -- each record adds to the ones before it
      await recordGutTimes(ws, [
        { ...verdict('tests/a_test.gd'), seconds },
        { ...verdict('tests/none_test.gd'), ran: 0 },
      ])
    const invalid = [
      '{"test": torn',
      '{"test":"tests/a_test.gd","seconds":-1,"at":"2026-11-22T00:00:00.000Z"}',
      '{"test":"tests/a_test.gd","seconds":1e999,"at":"2026-11-22T00:00:00.000Z"}',
      '{"test":"tests/a_test.gd","seconds":"9","at":"2026-11-22T00:00:00.000Z"}',
      '{"test":"tests/a_test.gd","seconds":9}',
      '{"test":"tests/a_test.gd","seconds":9,"at":"yesterday"}',
      '{"test":7,"seconds":9,"at":"2026-11-22T00:00:00.000Z"}',
    ]
    writeFileSync(
      gutTimesFile(ws),
      `${readFileSync(gutTimesFile(ws), 'utf8')}${invalid.join('\n')}\n`,
    )
    expect(gutTimes(ws)).toEqual(new Map([['tests/a_test.gd', 3]]))
  })
})
