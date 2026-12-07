import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it, vi } from 'vitest'

import { parseCardMemory } from '../src/gpu-card.ts'
import { gpuSize, reserveVramBytes, runVramBytes } from '../src/gpu-pool.ts'
import {
  gpuPool,
  ownEnv,
  poolStatus,
  poolsRoot,
  readJson,
  type Caller,
  processIdentity,
  protocol,
  stamped,
} from '../src/index.ts'
import type { SlotHolder } from '../src/slot-holder.ts'
import { caller, hold, type Holding } from './admission-support.ts'
import { checkout, until } from './fixtures.ts'

const mib = 2 ** 20
const closing: (() => void)[] = []
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  for (const close of closing.splice(0)) close()
})

/**
 * A checkout closed after the test.
 * @returns The checkout.
 */
function repo() {
  const made = checkout()
  closing.push(made.close)
  return made.ws
}

/**
 * A live GPU holder, or waiter, as a build before #230 wrote it: no `of`, its slots of a lease of 2.
 * @param slots - The slots it holds.
 * @param folder - Whether it holds or waits.
 */
function olderHolder(slots: number, folder: 'holders' | 'waiting' = 'holders'): void {
  const holders = join(gpuPool().directory, folder)
  mkdirSync(holders, { recursive: true })
  const holder: SlotHolder = {
    token: `older-${String(slots)}`,
    pid: process.pid,
    identity: processIdentity(process.pid),
    slots,
    covers: slots,
    operation: 'scenario run',
    checkout: '/older',
    job: null,
    since: new Date().toISOString(),
  }
  writeFileSync(join(holders, `${holder.token}.json`), JSON.stringify(stamped(holder)))
}

/**
 * A root caller sizing the GPU lease by the process's GODOT_DEV_GPU_SLOTS, waiting `waitMs`.
 * @param waitMs - Its wait's limit.
 * @returns The caller.
 */
const root = (waitMs: number): Caller => ({
  ...caller({ rest: { waitMs } }),
  env: { ...ownEnv() },
})

/**
 * A turn on the GPU for `operation`, held until released: the whole lease when timed.
 * @param ws - The checkout.
 * @param operation - The run's operation.
 * @param options - Whether it waits a bounded time, and its wait's limit.
 * @returns The holding.
 */
const turn = (
  ws: ReturnType<typeof repo>,
  operation: string,
  options: Readonly<{ timed?: boolean; waitMs?: number }> = {},
): Holding =>
  hold(ws, {
    operation,
    render: 'gpu',
    timed: options.timed === true,
    engines: [],
    inside: root(options.waitMs ?? 60_000),
  })

/**
 * A picture run that holds its slot until released.
 * @param ws - The checkout.
 * @returns The holding.
 */
const holdPicture = (ws: ReturnType<typeof repo>): Holding => turn(ws, 'scene shot')

/**
 * A picture's turn that takes a free slot or fails at once.
 * @param ws - The checkout.
 * @returns The holding.
 */
const tryPicture = (ws: ReturnType<typeof repo>): Holding => turn(ws, 'scene shot', { waitMs: 0 })

it('the lease admits only the drawn runs that fit beside the reserve', () => {
  const sized = (bytes: number) => gpuSize({}, () => bytes).size
  const threeFit = reserveVramBytes + 3 * runVramBytes
  expect(sized(threeFit)).toBe(3)
  expect(sized(threeFit - mib)).toBe(2)
})

it('a card no larger than the reserve still admits one drawn run', () => {
  expect(gpuSize({}, () => reserveVramBytes).size).toBe(1)
  expect(gpuSize({}, () => 2048 * mib).size).toBe(1)
})

it("a card that can't be read admits two drawn runs", () => {
  expect(gpuSize({}, () => parseCardMemory('')).size).toBe(2)
})

it('GODOT_DEV_GPU_SLOTS overrides the card, and a bad value fails naming it', () => {
  const unread = () => {
    throw new Error('the card was read')
  }
  expect(gpuSize({ GODOT_DEV_GPU_SLOTS: '6' }, unread)).toEqual({
    size: 6,
    source: 'GODOT_DEV_GPU_SLOTS',
  })
  const twoFit = reserveVramBytes + 2 * runVramBytes
  expect(gpuSize({ GODOT_DEV_GPU_SLOTS: '' }, () => twoFit).size).toBe(2)
  for (const bad of ['0', '2.5', 'four', '-1'])
    expect(() => gpuSize({ GODOT_DEV_GPU_SLOTS: bad }, unread)).toThrow(
      expect.objectContaining({ code: 'INVALID_ARGUMENT' }),
    )
})

it('a 16 GB card admits two drawn runs', () => {
  expect(gpuSize({}, () => parseCardMemory('16376')).size).toBe(2)
})

it('while a game is open, drawn runs take the card one at a time, whatever the size', async () => {
  vi.stubEnv('GODOT_DEV_GPU_SLOTS', '4')
  const ws = repo()
  const playing = join(poolsRoot(), 'playing')
  closing.push(() => {
    rmSync(playing, { force: true })
  })
  mkdirSync(poolsRoot(), { recursive: true })
  writeFileSync(
    playing,
    JSON.stringify({ protocol, pid: process.pid, identity: processIdentity(process.pid) }),
  )
  const first = tryPicture(ws)
  await first.ready
  await expect(tryPicture(ws).ready).rejects.toMatchObject({
    code: 'RESOURCE_BUSY',
    message: expect.stringContaining('while a game is open') as unknown,
  })
  // The same pid with another start time is a later process: the game has closed.
  writeFileSync(playing, JSON.stringify({ protocol, pid: process.pid, identity: '1' }))
  const second = tryPicture(ws)
  await second.ready
  await Promise.all([first.release(), second.release()])
})

it('a lease of 4 draws four pictures at once, and a timed run waits for them all and then draws alone', async () => {
  vi.stubEnv('GODOT_DEV_GPU_SLOTS', '4')
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const ws = repo()
  const pictures = [holdPicture(ws), holdPicture(ws), holdPicture(ws), holdPicture(ws)]
  await Promise.all(pictures.map((picture) => picture.ready))
  expect(poolStatus(gpuPool()).held).toBe(4)
  const timed = turn(ws, 'scenario run', { timed: true })
  await until(() => poolStatus(gpuPool()).waiting.length === 1)
  await Promise.all(pictures.slice(0, 3).map((picture) => picture.release()))
  expect(timed.granted()).toBe(false)
  await pictures[3]?.release()
  await timed.ready
  expect(poolStatus(gpuPool()).held).toBe(4)
  await timed.release()
})

it("a timed run's record holds the whole lease for a launch that sizes it otherwise, and an older build's sees it full", async () => {
  vi.stubEnv('GODOT_DEV_GPU_SLOTS', '3')
  const ws = repo()
  const timed = turn(ws, 'scenario run', { timed: true })
  await timed.ready
  const holders = join(gpuPool().directory, 'holders')
  const [file] = readdirSync(holders)
  const written = readJson<SlotHolder>(join(holders, String(file)))
  // An older build counts slots alone: 3 fill its lease of 2.
  expect(written).toMatchObject({ slots: 3, of: 3 })
  vi.stubEnv('GODOT_DEV_GPU_SLOTS', '5')
  expect(poolStatus(gpuPool()).free).toBe(0)
  await expect(tryPicture(ws).ready).rejects.toMatchObject({ code: 'RESOURCE_BUSY' })
  await timed.release()
  expect(poolStatus(gpuPool()).held).toBe(0)
})

it("an older build's timed run, both of its lease of 2, still keeps a larger lease's pictures out", async () => {
  vi.stubEnv('GODOT_DEV_GPU_SLOTS', '4')
  const ws = repo()
  olderHolder(2)
  expect(poolStatus(gpuPool()).held).toBe(4)
  await expect(tryPicture(ws).ready).rejects.toMatchObject({ code: 'RESOURCE_BUSY' })
})

it("an older build's picture takes one slot of a larger lease, so three more draw beside it", async () => {
  vi.stubEnv('GODOT_DEV_GPU_SLOTS', '4')
  const ws = repo()
  olderHolder(1)
  const grants: Holding[] = []
  // One at a time: a launch that may not wait may not wait for another's lock either.
  for (let picture = 0; picture < 3; picture += 1) {
    const grant = tryPicture(ws)
    // oxlint-disable-next-line eslint/no-await-in-loop -- one at a time, as the comment above says
    await grant.ready
    grants.push(grant)
  }
  expect(poolStatus(gpuPool()).held).toBe(4)
  await expect(tryPicture(ws).ready).rejects.toMatchObject({ code: 'RESOURCE_BUSY' })
  await Promise.all(grants.map((grant) => grant.release()))
})

it("a launch sized 3 queues behind an older build's waiter rather than take the slot that waiter needs of its 2", async () => {
  vi.stubEnv('GODOT_DEV_GPU_SLOTS', '3')
  const ws = repo()
  const held = tryPicture(ws)
  await held.ready
  olderHolder(1, 'waiting')
  // A slot of 3 is free beside the waiter's, but by the waiter's count of 2 one more holder fills it.
  for (let round = 0; round < 4; round += 1)
    // oxlint-disable-next-line eslint/no-await-in-loop -- one at a time, as the comment above says
    await expect(tryPicture(ws).ready).rejects.toMatchObject({ code: 'RESOURCE_BUSY' })
  expect(poolStatus(gpuPool()).held).toBe(1)
  await held.release()
})
