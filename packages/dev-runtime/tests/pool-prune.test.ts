import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, utimesSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { legacyIdleMs, poolsRoot, prunePools, repositoryPool, takeSlots } from '../src/index.ts'
import { mutex } from '../src/lock-dir.ts'
import { checkout } from './fixtures.ts'

const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0)) close()
})

/** A checkout and its pool, made by a granted and released launch, as a real run leaves it. */
async function usedPool(name: string) {
  const made = checkout(name)
  closing.push(made.close)
  const pool = repositoryPool(made.ws, { slots: 2, source: 'engine.slots' })
  ;(await takeSlots(made.ws, 1, { operation: 'test', pool })).release()
  return { ...made, pool }
}

/** A pool folder as builds before the root record left them: empty holders and waiting. */
function legacyPool(name: string, idleMs: number): string {
  const directory = join(poolsRoot(), name)
  const at = (Date.now() - idleMs) / 1000
  for (const sub of ['holders', 'waiting']) {
    mkdirSync(join(directory, sub), { recursive: true })
    utimesSync(join(directory, sub), at, at)
  }
  return directory
}

it('a granted launch records its main checkout in the pool', async () => {
  const { ws, pool } = await usedPool('recorded')
  expect(readFileSync(join(pool.directory, 'root'), 'utf8')).toBe(ws.mainRoot)
})

it('prunes a pool whose checkout is gone and keeps one whose checkout is there', async () => {
  const gone = await usedPool('gone')
  const live = await usedPool('live')
  gone.close()
  expect(prunePools()).toEqual([gone.pool.directory.split('/').at(-1)])
  expect(existsSync(gone.pool.directory)).toBe(false)
  expect(existsSync(live.pool.directory)).toBe(true)
})

it('keeps a pool whose checkout is gone while a launch holds it, and a launch after a prune makes it again', async () => {
  const made = checkout('held')
  const pool = repositoryPool(made.ws, { slots: 2, source: 'engine.slots' })
  const grant = await takeSlots(made.ws, 1, { operation: 'test', pool })
  made.close()
  expect(prunePools()).toEqual([])
  expect(existsSync(pool.directory)).toBe(true)
  grant.release()
  expect(prunePools()).toHaveLength(1)
  ;(await takeSlots(made.ws, 1, { operation: 'test', pool })).release()
  expect(readFileSync(join(pool.directory, 'root'), 'utf8')).toBe(made.ws.mainRoot)
})

it('prunes a legacy pool idle a day, and keeps one used since and the shared pools', () => {
  const idle = legacyPool('idle-0123456789ab', legacyIdleMs + 60_000)
  legacyPool('recent-0123456789ab', legacyIdleMs - 60_000)
  for (const name of ['gpu', 'memory', 'editor-ports', 'notapool'])
    legacyPool(name, legacyIdleMs + 60_000)
  expect(prunePools()).toEqual(['idle-0123456789ab'])
  expect(existsSync(idle)).toBe(false)
  expect(readdirSync(poolsRoot()).toSorted()).toEqual([
    'editor-ports',
    'gpu',
    'memory',
    'notapool',
    'recent-0123456789ab',
  ])
})

it("a launch waiting for a pool's lock takes it when a prune removes the pool meanwhile", async () => {
  const directory = join(poolsRoot(), 'raced-0123456789ab')
  const release = await mutex(join(directory, 'lock'), 'holder')
  const waiter = mutex(join(directory, 'lock'), 'waiter')
  release()
  rmSync(directory, { recursive: true })
  const unlock = await waiter
  expect(existsSync(join(directory, 'lock'))).toBe(true)
  unlock()
})
