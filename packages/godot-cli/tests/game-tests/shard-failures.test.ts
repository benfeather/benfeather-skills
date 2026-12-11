// A sharded run's failures: a shard failing as a whole stops its siblings, the merged run names it
// first, then those it stopped, with the verdicts GUT had printed, and a rejected launch stays the
// run's error.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { ToolError } from '@benfeather-skills/engine-runtime'
import { afterAll, describe, expect, it } from 'vitest'

import { shardRuns } from '../../src/game-tests/play-shards.ts'
import { launchFailed } from '../../src/game-tests/report.ts'
import type { GutRun } from '../../src/game-tests/run.ts'
import { mergeRuns, settleShards } from '../../src/game-tests/shards.ts'
import { run, verdict } from '../support/gut-run.ts'

/** A shard's play in a settleShards test: given the shared signal, its run. */
type Play = (signal: AbortSignal) => Promise<Readonly<{ run: GutRun }>>

/**
 * A shard the test ends by hand: `gives` its run or `fails` its launch; `told` as stoppable's.
 * @returns A shard the test ends by hand.
 */
function held(): {
  play: Play
  gives: (gut: Readonly<GutRun>) => void
  fails: (error: Readonly<Error>) => void
  told: () => boolean
} {
  const { promise, resolve, reject } = Promise.withResolvers<Readonly<{ run: GutRun }>>()
  let shared: AbortSignal | undefined
  return {
    play: (signal) => {
      shared = signal
      return promise
    },
    told: () => shared?.aborted === true,
    gives: (gut) => {
      resolve({ run: gut })
    },
    fails: reject,
  }
}

/**
 * A shard that plays until told to stop, then cleans up until the test calls `release`: `told` is
 * whether the shared signal reached it.
 * @returns A shard that plays until told to stop, then cleans up until the test calls `release`.
 */
function stoppable(): { play: Play; told: () => boolean; release: () => void } {
  const cleanup = Promise.withResolvers<void>()
  const stopped = Promise.withResolvers<never>()
  let told = false
  const stop = async (signal: AbortSignal): Promise<void> => {
    told = true
    await cleanup.promise
    stopped.reject(signal.reason instanceof Error ? signal.reason : new Error('aborted'))
  }
  return {
    play: (signal) => {
      signal.addEventListener('abort', () => {
        void stop(signal)
      })
      return stopped.promise
    },
    told: () => told,
    release: cleanup.resolve,
  }
}

/**
 * Every promise reaction queued so far has run: no clock, only the queue drained.
 * @returns Every promise reaction queued so far has run.
 */
const drained = (): Promise<void> =>
  new Promise((resolve) => {
    setImmediate(resolve)
  })

/**
 * The shards played at once under `signal`: how each ended, and whether they have all ended yet.
 * @param shards - The shards.
 * @param signal - Cancels it.
 * @returns The shards played at once under `signal`.
 */
function settle(
  shards: readonly Play[],
  signal = new AbortController().signal,
): { ends: Promise<string[]>; settled: () => boolean } {
  let settled = false
  const play = async (): Promise<string[]> => {
    try {
      const ends = await settleShards(shards, signal, (shard, _index, shared) => shard(shared))
      return ends.map((end) => (end.kind === 'failed' ? `failed ${String(end.error)}` : end.kind))
    } finally {
      settled = true
    }
  }
  return { ends: play(), settled: () => settled }
}

describe('settleShards', () => {
  it('stops the siblings of a shard that fails as a whole, and waits for each to clean up', async () => {
    const [a, b, c] = [stoppable(), held(), stoppable()]
    const run3 = settle([a.play, b.play, c.play])
    await drained()
    expect([a.told(), c.told()]).toEqual([false, false])

    b.gives(run(['b'], { problem: "it reached the run's cap of 2 s" }))
    await drained()
    expect([a.told(), c.told()]).toEqual([true, true])
    expect(run3.settled()).toBe(false)

    a.release()
    await drained()
    expect(run3.settled()).toBe(false)

    c.release()
    expect(await run3.ends).toEqual(['stopped', 'played', 'stopped'])
  })

  it('stops the siblings of a launch rejected, keeping the run of the one that finished', async () => {
    const [a, b, c] = [held(), held(), stoppable()]
    const busy = new ToolError('RESOURCE_BUSY', 'Godot slots held by scenario run')
    const run3 = settle([a.play, b.play, c.play])

    a.gives(run(['a']))
    await drained()
    expect(c.told()).toBe(false)

    b.fails(busy)
    await drained()
    expect(c.told()).toBe(true)
    expect(run3.settled()).toBe(false)

    c.release()
    expect(await run3.ends).toEqual(['played', `failed ${String(busy)}`, 'stopped'])
  })

  it('lets every shard finish when one only fails an assertion', async () => {
    const [a, b] = [held(), held()]
    const both = settle([a.play, b.play])

    a.gives(run([], { results: [verdict('a', false)], exitCode: 1 }))
    await drained()
    expect(b.told()).toBe(false)
    expect(both.settled()).toBe(false)

    b.gives(run(['b']))
    expect(await both.ends).toEqual(['played', 'played'])
  })

  it('fails with the run’s own cancellation once every shard has ended', async () => {
    const cancel = new AbortController()
    const [a, b] = [stoppable(), stoppable()]
    const both = settle([a.play, b.play], cancel.signal)

    cancel.abort(new Error('cancelled'))
    await drained()
    expect([a.told(), b.told()]).toEqual([true, true])
    a.release()
    await drained()
    expect(both.settled()).toBe(false)

    b.release()
    await expect(both.ends).rejects.toThrow('cancelled')
  })
})

const outputs = { log: '/job/logs/gut.log', junit: '/job/logs/gut.junit.xml', seconds: 12 }

describe('mergeRuns of a failed shard', () => {
  it('names the shard that failed as the cause, then the shards it stopped', () => {
    const merged = mergeRuns(
      ['a', 'b', 'c'],
      [
        { tests: ['a'], run: run([], { log: '/job/logs/gut-1.log' }), stopped: true },
        { tests: ['b'], run: run([], { problem: 'could not start: RESOURCE_BUSY: held' }) },
        { tests: ['c'], run: run(['c']) },
      ],
      outputs,
    )
    expect(merged.problem).toBe(
      'shard 2 of 3 (1 files): could not start: RESOURCE_BUSY: held; stopped when it failed: shard 1 of 3 (1 files)',
    )
    expect(merged.results.map((r) => r.test)).toEqual(['c'])
  })
})

describe('shardRuns of shards that gave no run', () => {
  const folder = mkdtempSync(join(tmpdir(), 'shard-runs-'))
  afterAll(() => {
    rmSync(folder, { recursive: true })
  })

  it('keeps the verdict of each file GUT printed a summary for, and none for the rest', () => {
    const log = join(folder, 'gut-1.log')
    writeFileSync(
      log,
      [
        'res://tests/a_test.gd',
        '* test_one',
        '* test_two',
        '2/2 passed.',
        'res://tests/b_test.gd',
        '* test_one',
        '1/2 passed.',
        'res://tests/c_test.gd',
        '* test_one',
      ].join('\n'),
    )
    const tests = ['tests/a_test.gd', 'tests/b_test.gd', 'tests/c_test.gd', 'tests/d_test.gd']
    const [stopped, unstarted, crashed, thrown] = shardRuns([
      { shard: { tests, log }, kind: 'stopped' },
      {
        shard: { tests: ['tests/e_test.gd'], log: join(folder, 'gut-2.log') },
        kind: 'failed',
        error: new ToolError('RESOURCE_BUSY', 'held'),
      },
      {
        shard: { tests: ['tests/f_test.gd'], log: join(folder, 'gut-3.log') },
        kind: 'failed',
        error: new Error('no project'),
      },
      {
        shard: { tests: ['tests/g_test.gd'], log: join(folder, 'gut-4.log') },
        kind: 'failed',
        error: 'gone',
      },
    ])
    expect(stopped?.stopped).toBe(true)
    expect(stopped?.run.results.map((r) => [r.test, r.ok, r.passed, r.ran])).toEqual([
      ['tests/a_test.gd', true, 2, 2],
      ['tests/b_test.gd', false, 1, 2],
    ])
    expect(unstarted?.run).toMatchObject({
      results: [],
      problem: 'could not start: RESOURCE_BUSY: held',
    })
    expect(crashed?.run.problem).toBe('could not start: no project')
    expect(thrown?.run.problem).toBe('could not start: gone')
  })
})

describe('launchFailed', () => {
  const merged = run(['a'], {
    problem: 'shard 2 of 2 (1 files): could not start',
    log: '/job/gut.log',
  })

  it('keeps the launch failure’s code, retryable and details, the run’s verdicts beside them', () => {
    const busy = new ToolError(
      'RESOURCE_BUSY',
      'Slots held.',
      { holders: ['x'] },
      { retryable: true },
    )
    const failure = launchFailed(busy, ['a', 'b'], merged)
    expect(failure).toMatchObject({ code: 'RESOURCE_BUSY', retryable: true, cause: busy })
    expect(failure.message).toMatch(
      /^Slots held\. That stopped the run's other shards: 1 of 2 tests passed; 1 not reported; FAIL exit: shard 2 of 2 \(1 files\): could not start; ok a/u,
    )
    expect(failure.details).toMatchObject({
      holders: ['x'],
      verdict: { outcome: 'failed' },
      run: { log: '/job/gut.log', junit: '/job/logs/gut-x.junit.xml' },
    })
  })

  it('keeps a failure that is not the machine’s as it is: not retryable, its details whatever they are', () => {
    const missing = new ToolError('ENGINE_MISSING', 'No Godot.', 'godot')
    const failure = launchFailed(missing, ['a'], merged)
    expect(failure).toMatchObject({ code: 'ENGINE_MISSING', retryable: false })
    expect(failure.details).toMatchObject({ details: 'godot', run: { log: '/job/gut.log' } })
  })

  it('keeps no details of a failure that has none', () => {
    const failure = launchFailed(new ToolError('ENGINE_MISSING', 'No Godot.'), ['a'], merged)
    expect(failure.details).not.toHaveProperty('details')
  })
})
