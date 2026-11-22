import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { newOwner, poolsRoot, prunePools, repositoryPool, takeSlots } from '../src/index.ts'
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

/**
 * A pool folder as builds before the root record left them: empty holders and waiting, `idleMs`
 * old.
 */
function unrecordedPool(name: string, idleMs: number): string {
  const directory = join(poolsRoot(), name)
  const at = (Date.now() - idleMs) / 1000
  for (const sub of ['holders', 'waiting']) {
    mkdirSync(join(directory, sub), { recursive: true })
    utimesSync(join(directory, sub), at, at)
  }
  return directory
}

/** A pool nothing holds whose recorded checkout is gone. */
function orphanPool(name: string): string {
  const directory = unrecordedPool(name, 0)
  writeFileSync(join(directory, 'root'), join(poolsRoot(), 'gone-checkout'))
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

it('keeps a pool that records no checkout however long it is idle, and the shared pools', () => {
  const week = 7 * 24 * 60 * 60 * 1000
  for (const name of ['idle-0123456789ab', 'gpu', 'memory', 'editor-ports', 'notapool'])
    unrecordedPool(name, week)
  expect(prunePools()).toEqual([])
  expect(readdirSync(poolsRoot()).toSorted()).toEqual([
    'editor-ports',
    'gpu',
    'idle-0123456789ab',
    'memory',
    'notapool',
  ])
})

it('prunes a pool whose admission lock a dead process holds', () => {
  const directory = orphanPool('deadlock-0123456789ab')
  mkdirSync(join(directory, 'lock'))
  const dead = { ...newOwner('dead holder'), pid: 2147483647 }
  writeFileSync(join(directory, 'lock', 'owner.json'), JSON.stringify(dead))
  expect(prunePools()).toEqual(['deadlock-0123456789ab'])
  expect(existsSync(directory)).toBe(false)
})

it('keeps a pool whose admission lock a live process holds', async () => {
  const directory = orphanPool('locked-0123456789ab')
  const unlock = await mutex(join(directory, 'lock'), 'live holder')
  expect(prunePools()).toEqual([])
  unlock()
  expect(prunePools()).toEqual(['locked-0123456789ab'])
})

it('prunes the pools once and fails none when several processes prune at once', async () => {
  const names = Array.from({ length: 60 }, (_, i) => `race${String(i)}-0123456789ab`)
  for (const name of names) orphanPool(name)
  // Each child prunes at the same moment, past their start-up, and fails should prunePools throw.
  const script = `
    import { prunePools } from ${JSON.stringify(join(import.meta.dirname, '../src/index.ts'))}
    await Bun.sleep(${String(Date.now() + 1500)} - Date.now())
    prunePools()
  `
  const children = Array.from({ length: 8 }, () =>
    Bun.spawn(['bun', '-e', script], {
      env: { ...process.env },
      stderr: 'pipe',
    }),
  )
  const ends = await Promise.all(
    children.map(async (child) => ({
      code: await child.exited,
      stderr: await new Response(child.stderr).text(),
    })),
  )
  expect(ends).toEqual(children.map(() => ({ code: 0, stderr: '' })))
  expect(readdirSync(poolsRoot())).toEqual([])
}, 30_000)

it('skips a pool it cannot read and prunes the rest, never throwing', () => {
  const unreadable = orphanPool('unreadable-0123456789ab')
  rmSync(join(unreadable, 'root'))
  mkdirSync(join(unreadable, 'root'))
  orphanPool('orphan-0123456789ab')
  expect(prunePools()).toEqual(['orphan-0123456789ab'])
  expect(existsSync(unreadable)).toBe(true)
})

it('removes a pool folder a prune that died left renamed aside', () => {
  const aside = unrecordedPool('aside-0123456789ab.pruned.0b8c2f1e4a5d4c3b9e7f0123456789ab', 0)
  expect(prunePools()).toEqual([])
  expect(existsSync(aside)).toBe(false)
})

it('keeps a live pool whose checkout is named like a folder renamed aside', async () => {
  const { pool } = await usedPool('project.pruned-0b8c2f1e-4a5d-4c3b-9e7f')
  expect(prunePools()).toEqual([])
  expect(existsSync(pool.directory)).toBe(true)
})

it('a launch whose checkout it cannot record still runs, and leaves no holder behind', async () => {
  const made = checkout('unrecorded')
  closing.push(made.close)
  const pool = repositoryPool(made.ws, { slots: 2, source: 'engine.slots' })
  mkdirSync(join(pool.directory, 'root'), { recursive: true })
  const grant = await takeSlots(made.ws, 1, { operation: 'test', pool })
  grant.release()
  expect(readdirSync(join(pool.directory, 'holders'))).toEqual([])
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
