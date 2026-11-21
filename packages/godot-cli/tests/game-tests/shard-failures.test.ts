// A sharded run's failures: a shard failing as a whole stops its siblings, and the merged run names
// it first, then those it stopped.
import { ToolError } from 'dev-runtime'
import { describe, expect, it } from 'vitest'

import type { GutRun } from '../../src/game-tests/run.ts'
import { mergeRuns, settleShards } from '../../src/game-tests/shards.ts'
import { run, verdict } from '../support/gut-run.ts'

/** A shard's play in a settleShards test: given the shared signal, its run. */
type Play = (signal: AbortSignal) => Promise<Readonly<{ run: GutRun }>>

/** A promise of what `give` gives, or of its throw, after `ms`. */
const after = <T>(ms: number, give: () => T): Promise<T> =>
  new Promise((resolve, reject) => {
    setTimeout(() => {
      try {
        resolve(give())
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    }, ms)
  })

/** A shard that gives `gut` after `ms`. */
const plays =
  (ms: number, gut: GutRun): Play =>
  () =>
    after(ms, () => ({ run: gut }))

/** A shard whose launch is rejected with what `error` makes after `ms`. */
const rejects =
  (ms: number, error: () => Error): Play =>
  () =>
    after(ms, () => {
      throw error()
    })

/** A shard that plays until stopped, then cleans up for 20 ms and calls `cleaned`. */
const stoppable =
  (cleaned: () => void): Play =>
  (signal) =>
    new Promise((_, reject) => {
      signal.addEventListener('abort', () => {
        setTimeout(() => {
          cleaned()
          reject(signal.reason instanceof Error ? signal.reason : new Error('aborted'))
        }, 20)
      })
    })

/** A shard that passes after 20 ms, noting whether it had been told to stop by then. */
const watching =
  (seen: (stopped: boolean) => void): Play =>
  (signal) =>
    after(20, () => {
      seen(signal.aborted)
      return { run: run(['b']) }
    })

/** How each of `shards` ended, played at once under `signal`. */
async function settle(
  shards: readonly Play[],
  signal = new AbortController().signal,
): Promise<string[]> {
  const ends = await settleShards(shards.length, signal, (index, shared) => {
    const play = shards[index]
    if (play === undefined) throw new Error(`no shard ${index}`)
    return play(shared)
  })
  return ends.map((end) => (end.kind === 'failed' ? `failed ${String(end.error)}` : end.kind))
}

describe('settleShards', () => {
  it('stops the siblings of a shard that fails as a whole, once they have cleaned up', async () => {
    const cleaned: string[] = []
    const hung = run(['b'], { problem: "it reached the run's cap of 2 s" })
    const ends = await settle([
      stoppable(() => {
        cleaned.push('a')
      }),
      plays(5, hung),
      stoppable(() => {
        cleaned.push('c')
      }),
    ])
    expect(ends).toEqual(['stopped', 'played', 'stopped'])
    expect(cleaned.toSorted((a, b) => a.localeCompare(b))).toEqual(['a', 'c'])
  })

  it('stops the siblings of a launch rejected, keeping the verdicts of those that finished', async () => {
    const cleaned: string[] = []
    const busy = new ToolError('RESOURCE_BUSY', 'Godot slots held by scenario run')
    const ends = await settle([
      plays(1, run(['a'])),
      rejects(10, () => busy),
      stoppable(() => {
        cleaned.push('c')
      }),
    ])
    expect(ends).toEqual(['played', `failed ${String(busy)}`, 'stopped'])
    expect(cleaned).toEqual(['c'])
  })

  it('lets every shard finish when one only fails an assertion', async () => {
    const stopped: boolean[] = []
    const failing = run([], { results: [verdict('a', false)], exitCode: 1 })
    expect(
      await settle([
        plays(1, failing),
        watching((was) => {
          stopped.push(was)
        }),
      ]),
    ).toEqual(['played', 'played'])
    expect(stopped).toEqual([false])
  })

  it('fails with the run’s own cancellation once every shard has ended', async () => {
    const cancel = new AbortController()
    const cleaned: string[] = []
    const shard = stoppable(() => {
      cleaned.push('x')
    })
    const settling = settle([shard, shard], cancel.signal)
    cancel.abort(new Error('cancelled'))
    await expect(settling).rejects.toThrow('cancelled')
    expect(cleaned).toHaveLength(2)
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
