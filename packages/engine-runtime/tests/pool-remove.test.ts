import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { newOwner, releaseLock, removePool, repositoryPool, takeLock } from '../src/index.ts'
import { poolFolder, type RecordSide } from '../src/pool-folder.ts'
import { processRecord } from '../src/process-record.ts'
import { checkout } from './fixtures.ts'

const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0)) close()
})

/** A scratch checkout's engine slot pool, its folder made, closed after the test. */
function pool() {
  const made = checkout()
  closing.push(made.close)
  const engine = repositoryPool(made.ws, { slots: 2, source: 'engine.slots' })
  for (const side of ['holders', 'waiting'])
    mkdirSync(join(engine.directory, side), { recursive: true })
  return engine
}

/** Writes a record on `side` of `pool`'s folder for process `pid`. */
function record(engine: ReturnType<typeof pool>, side: RecordSide, pid: number): void {
  poolFolder(engine).write(side, {
    token: crypto.randomUUID(),
    ...processRecord(pid),
    slots: 1,
    covers: 1,
    operation: 'engine run',
    checkout: '/checkout',
    job: null,
    since: new Date().toISOString(),
  })
}

/** The pid of a process that has exited. */
const deadPid = (): number => Bun.spawnSync(['true']).pid

it("removes a pool's folder that no live process holds or waits for, with its dead records", () => {
  const engine = pool()
  record(engine, 'holders', deadPid())
  expect(removePool(engine)).toBe(true)
  expect(existsSync(engine.directory)).toBe(false)
})

it('counts a pool that is already gone as removed', () => {
  const engine = pool()
  expect(removePool(engine)).toBe(true)
  expect(removePool(engine)).toBe(true)
})

it.each<RecordSide>(['holders', 'waiting'])('keeps a pool with a live record in %s', (side) => {
  const engine = pool()
  record(engine, side, process.pid)
  expect(removePool(engine)).toBe(false)
  expect(poolFolder(engine).live(side)).toHaveLength(1)
})

it('keeps a pool whose lock another holds, and leaves that lock alone', () => {
  const engine = pool()
  const lock = join(engine.directory, 'lock')
  const owner = newOwner('engine run')
  expect(takeLock(lock, owner)).toBe(true)
  expect(removePool(engine)).toBe(false)
  expect(existsSync(join(lock, 'owner.json'))).toBe(true)
  releaseLock(lock, owner.token)
})

it('leaves the other pools beside it alone', () => {
  const engine = pool()
  const other = pool()
  removePool(engine)
  expect(existsSync(join(other.directory, 'holders'))).toBe(true)
})
