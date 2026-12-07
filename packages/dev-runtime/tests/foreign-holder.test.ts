import {
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { heartbeatWatches } from '../src/heartbeat-watches.ts'
import { heartbeatTiming } from '../src/heartbeat.ts'
import { processIdentity, repositoryPool } from '../src/index.ts'
import { reap } from '../src/reap.ts'
import { engineHeld } from './admission-support.ts'
import { checkout } from './fixtures.ts'
import { elsewhere, namespaces, staleLater } from './foreign-job.ts'

/** A slot's holder as its pool record keeps it. */
type SlotHolder = ReturnType<typeof reap>[number]

const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0)) close()
})

/** A checkout's engine slot pool, closed after the test. */
function pool() {
  const made = checkout()
  closing.push(made.close)
  return { ws: made.ws, pool: repositoryPool(made.ws, { slots: 2, source: 'engine.slots' }) }
}

it.skipIf(!namespaces)(
  'a slot holder in a pid namespace that died is reaped once its record goes unbeaten for staleMs',
  () => {
    const holders = join(pool().pool.directory, 'holders')
    mkdirSync(holders, { recursive: true })
    // Pid 1 answers kill(pid, 0) with EPERM here, as a dead namespace's pid can: it reads alive.
    const holder: SlotHolder & { namespace: string } = {
      token: 'foreign',
      pid: 1,
      identity: processIdentity(1),
      namespace: elsewhere,
      slots: 1,
      covers: 1,
      operation: 'engine run',
      checkout: '/elsewhere',
      job: null,
      since: new Date().toISOString(),
    }
    const file = join(holders, 'foreign.json')
    writeFileSync(file, JSON.stringify(holder))
    expect(reap(holders)).toHaveLength(1)
    expect(staleLater(() => reap(holders))).toHaveLength(0)
    expect(existsSync(file)).toBe(false)
    expect(heartbeatWatches.has(file)).toBe(false)
  },
)

// One fake clock for every beat: the beat's interval outlives a test, so it must keep its clock.
describe('beating', () => {
  beforeAll(() => vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] }))
  afterAll(() => vi.useRealTimers())

  it.skipIf(!namespaces)(
    'a slot holder records its pid namespace and beats its record while it holds',
    async () => {
      const { ws, pool: slots } = pool()
      const grant = await engineHeld(ws, 'engine run')
      try {
        const [name] = readdirSync(join(slots.directory, 'holders'))
        const file = join(slots.directory, 'holders', String(name))
        const record = JSON.parse(await Bun.file(file).text()) as { namespace?: string }
        expect(record.namespace).toBeTruthy()
        const long = new Date(Date.now() - 10 * 60_000)
        utimesSync(file, long, long)
        vi.advanceTimersByTime(heartbeatTiming.beatMs)
        expect(statSync(file).mtimeMs).toBeGreaterThan(Date.now() - heartbeatTiming.beatMs)
      } finally {
        await grant.release()
      }
    },
  )
})

it.skipIf(!namespaces)(
  'a foreign slot record its owner removed is watched no more once the folder is reaped again',
  () => {
    const holders = join(pool().pool.directory, 'holders')
    mkdirSync(holders, { recursive: true })
    const holder: SlotHolder & { namespace: string } = {
      token: 'foreign',
      pid: 1,
      identity: processIdentity(1),
      namespace: elsewhere,
      slots: 1,
      covers: 1,
      operation: 'engine run',
      checkout: '/elsewhere',
      job: null,
      since: new Date().toISOString(),
    }
    const file = join(holders, 'foreign.json')
    writeFileSync(file, JSON.stringify(holder))
    reap(holders)
    expect(heartbeatWatches.has(file)).toBe(true)
    // A watch in another folder, which this listing says nothing about, stays.
    const other = join(holders, '..', 'queue', 'ticket.json')
    heartbeatWatches.set(other, { mtimeMs: 0, since: Date.now() })
    rmSync(file)
    reap(holders)
    expect(heartbeatWatches.has(file)).toBe(false)
    expect(heartbeatWatches.has(other)).toBe(true)
    heartbeatWatches.delete(other)
  },
)
