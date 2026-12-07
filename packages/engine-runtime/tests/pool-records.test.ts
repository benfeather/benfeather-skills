import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { describeWait, poolReport, poolStatus, repositoryPool } from '../src/index.ts'
import { processRecord } from '../src/process-record.ts'
import { liveGrant } from '../src/slot-holder.ts'
import { stamped } from '../src/protocol.ts'
import { checkout } from './fixtures.ts'

const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0)) close()
})

/**
 * A scratch checkout and its engine pool of 2, with its folders made.
 * @returns The checkout and its pool.
 */
function aPool() {
  const { ws, close } = checkout()
  closing.push(close)
  const pool = repositoryPool(ws, { slots: 2, source: 'engine.slots' })
  for (const side of ['holders', 'waiting'])
    mkdirSync(join(pool.directory, side), { recursive: true })
  return { ws, pool }
}

const since = '2026-01-01T00:00:00.000Z'
const dead = { pid: 2_147_483_647, identity: 'absent' }

/**
 * Writes `fields` as the record `token` on `side` of `directory`.
 * @param directory - The pool's folder.
 * @param side - Whether it holds or waits.
 * @param token - The record's token.
 * @param fields - The record's fields.
 */
function write(directory: string, side: string, token: string, fields: object): void {
  const record = {
    token,
    ...processRecord(process.pid),
    slots: 1,
    operation: 'engine run',
    checkout: '/checkout',
    job: null,
    since,
    ...fields,
  }
  writeFileSync(join(directory, side, `${token}.json`), JSON.stringify(stamped(record)))
}

it("a pool's records read whole, a torn one skipped and a dead holder's marked stale", () => {
  const { ws, pool } = aPool()
  write(pool.directory, 'holders', 'live', { job: 'render-1', parent: 'outer' })
  write(pool.directory, 'holders', 'gone', dead)
  writeFileSync(join(pool.directory, 'holders', 'torn.json'), '{')
  const { holders } = poolStatus(pool)
  expect(holders).toHaveLength(2)
  expect(holders.find((h) => h.token === 'live')).toMatchObject({
    job: 'render-1',
    parent: 'outer',
  })
  expect(holders.find((h) => h.token === 'gone')).toMatchObject({ stale: true })
  expect(poolReport(ws, pool)).toMatchObject({
    holders: expect.arrayContaining([expect.objectContaining({ stale: true })]),
  })
})

it("a wait names a live holder's job, and leaves out a dead one", () => {
  const { ws, pool } = aPool()
  write(pool.directory, 'holders', 'live', { job: 'render-1' })
  write(pool.directory, 'holders', 'gone', { ...dead, operation: 'dead run' })
  const said = describeWait(ws, pool, { slots: 1, since })
  expect(said).toContain('engine run (job render-1, pid')
  expect(said).not.toContain('dead run')
})

it('waiters queued at the same moment queue by token', () => {
  const { pool } = aPool()
  write(pool.directory, 'waiting', 'b', {})
  write(pool.directory, 'waiting', 'a', {})
  write(pool.directory, 'waiting', 'c', {})
  expect(poolStatus(pool).waiting.map((w) => w.token)).toEqual(['a', 'b', 'c'])
})

it('a grant whose holder died is no grant, nor one under a token that names no file', () => {
  const { pool } = aPool()
  write(pool.directory, 'holders', 'gone', dead)
  write(pool.directory, 'holders', 'live', {})
  expect(liveGrant(pool.directory, 'gone')).toBeUndefined()
  expect(liveGrant(pool.directory, '../live')).toBeUndefined()
  expect(liveGrant(pool.directory, 'live')).toMatchObject({ token: 'live' })
})
