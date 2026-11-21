import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it, vi } from 'vitest'

import {
  gpuPool,
  gpuSize,
  parseCardMemory,
  poolStatus,
  runVramBytes,
  takeSlots,
  withGpu,
  type SlotHolder,
} from '../src/index.ts'
import { processIdentity } from '../src/process-identity.ts'
import { checkout, until } from './fixtures.ts'
import './pools.ts'

const mib = 2 ** 20
const closing: (() => void)[] = []
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  for (const close of closing.splice(0)) close()
})

/** A checkout closed after the test. */
function repo() {
  const made = checkout()
  closing.push(made.close)
  return made.ws
}

/** A live GPU holder, or waiter, as a build before #230 wrote it: no `of`, its slots of a lease of 2. */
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
  writeFileSync(join(holders, `${holder.token}.json`), JSON.stringify(holder))
}

/** A picture run that holds its slot until `release` is called. */
function holdPicture(ws: ReturnType<typeof repo>) {
  let release = () => {}
  let holding = false
  const done = withGpu(ws, 'gpu', { operation: 'scene shot' }, () => {
    holding = true
    return new Promise<void>((resolve) => {
      release = resolve
    })
  })
  return {
    done,
    held: () => holding,
    release: () => {
      release()
    },
  }
}

it("nvidia-smi's total memory reads as bytes of the first card", () => {
  expect(parseCardMemory('16376\n')).toBe(16376 * mib)
  expect(parseCardMemory('24564\n8192\n')).toBe(24564 * mib)
  expect(parseCardMemory('')).toBeUndefined()
  expect(parseCardMemory('[N/A]\n')).toBeUndefined()
})

it("the lease holds as many drawn runs as the card's memory does at a run's budget, at least one", () => {
  const sized = (bytes: number) => gpuSize({}, () => bytes).size
  expect(sized(16376 * mib)).toBe(3)
  expect(sized(24564 * mib)).toBe(4)
  expect(sized(4 * runVramBytes)).toBe(4)
  expect(sized(8192 * mib)).toBe(1)
  expect(sized(2048 * mib)).toBe(1)
  expect(gpuSize({}, () => 16376 * mib).source).toBe(
    "the card's 16 GB at 5 GB a drawn run (GODOT_DEV_GPU_SLOTS sets it)",
  )
})

it('GODOT_DEV_GPU_SLOTS overrides the card, and a bad value fails naming it', () => {
  const unread = () => {
    throw new Error('the card was read')
  }
  expect(gpuSize({ GODOT_DEV_GPU_SLOTS: '6' }, unread)).toEqual({
    size: 6,
    source: 'GODOT_DEV_GPU_SLOTS',
  })
  expect(gpuSize({ GODOT_DEV_GPU_SLOTS: '' }, () => 24564 * mib).size).toBe(4)
  for (const bad of ['0', '2.5', 'four', '-1'])
    expect(() => gpuSize({ GODOT_DEV_GPU_SLOTS: bad }, unread)).toThrow(
      expect.objectContaining({ code: 'INVALID_ARGUMENT' }),
    )
})

it("two drawn runs share the card where it can't be read", () => {
  expect(gpuSize({}, () => parseCardMemory(''))).toEqual({
    size: 2,
    source: "two drawn runs, as nvidia-smi can't read the card (GODOT_DEV_GPU_SLOTS sets it)",
  })
})

it('a lease of 4 draws four pictures at once, and a timed run waits for them all and then draws alone', async () => {
  vi.stubEnv('GODOT_DEV_GPU_SLOTS', '4')
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const ws = repo()
  const pictures = [holdPicture(ws), holdPicture(ws), holdPicture(ws), holdPicture(ws)]
  await until(() => pictures.every((p) => p.held()))
  expect(poolStatus(gpuPool()).held).toBe(4)
  let timedHeld: number | undefined
  const timed = withGpu(ws, 'gpu', { operation: 'scenario run', timed: true }, () => {
    timedHeld = poolStatus(gpuPool()).held
    return Promise.resolve()
  })
  await until(() => poolStatus(gpuPool()).waiting.length === 1)
  for (const picture of pictures.slice(0, 3)) picture.release()
  await Promise.all(pictures.slice(0, 3).map((p) => p.done))
  expect(timedHeld).toBeUndefined()
  pictures[3]?.release()
  await timed
  expect(timedHeld).toBe(4)
})

it("a timed run's record holds the whole lease for a launch that sizes it otherwise, and an older build's sees it full", async () => {
  vi.stubEnv('GODOT_DEV_GPU_SLOTS', '3')
  const ws = repo()
  const timed = await takeSlots(ws, gpuPool().size, { pool: gpuPool(), operation: 'scenario run' })
  const holders = join(gpuPool().directory, 'holders')
  const [file] = readdirSync(holders)
  const written = JSON.parse(readFileSync(join(holders, String(file)), 'utf8')) as SlotHolder
  // An older build counts slots alone: 3 fill its lease of 2.
  expect(written).toMatchObject({ slots: 3, of: 3 })
  vi.stubEnv('GODOT_DEV_GPU_SLOTS', '5')
  expect(poolStatus(gpuPool()).free).toBe(0)
  await expect(
    takeSlots(ws, 1, { pool: gpuPool(), operation: 'scene shot', waitMs: 0 }),
  ).rejects.toMatchObject({ code: 'RESOURCE_BUSY' })
  timed.release()
  expect(poolStatus(gpuPool()).held).toBe(0)
})

it("an older build's timed run, both of its lease of 2, still keeps a larger lease's pictures out", async () => {
  vi.stubEnv('GODOT_DEV_GPU_SLOTS', '4')
  const ws = repo()
  olderHolder(2)
  expect(poolStatus(gpuPool()).held).toBe(4)
  await expect(
    takeSlots(ws, 1, { pool: gpuPool(), operation: 'scene shot', waitMs: 0 }),
  ).rejects.toMatchObject({ code: 'RESOURCE_BUSY' })
})

it("an older build's picture takes one slot of a larger lease, so three more draw beside it", async () => {
  vi.stubEnv('GODOT_DEV_GPU_SLOTS', '4')
  const ws = repo()
  olderHolder(1)
  const grants = [
    await takeSlots(ws, 1, { pool: gpuPool(), operation: 'scene shot', waitMs: 0 }),
    await takeSlots(ws, 1, { pool: gpuPool(), operation: 'scene shot', waitMs: 0 }),
    await takeSlots(ws, 1, { pool: gpuPool(), operation: 'scene shot', waitMs: 0 }),
  ]
  expect(poolStatus(gpuPool()).held).toBe(4)
  await expect(
    takeSlots(ws, 1, { pool: gpuPool(), operation: 'scene shot', waitMs: 0 }),
  ).rejects.toMatchObject({ code: 'RESOURCE_BUSY' })
  for (const grant of grants) grant.release()
})

it("a launch sized 3 queues behind an older build's waiter rather than take the slot that waiter needs of its 2", async () => {
  vi.stubEnv('GODOT_DEV_GPU_SLOTS', '3')
  const ws = repo()
  const held = await takeSlots(ws, 1, { pool: gpuPool(), operation: 'scene shot', waitMs: 0 })
  olderHolder(1, 'waiting')
  // A slot of 3 is free beside the waiter's, but by the waiter's count of 2 one more holder fills it.
  for (let round = 0; round < 4; round += 1)
    await expect(
      takeSlots(ws, 1, { pool: gpuPool(), operation: 'scene shot', waitMs: 0 }),
    ).rejects.toMatchObject({ code: 'RESOURCE_BUSY' })
  expect(poolStatus(gpuPool()).held).toBe(1)
  held.release()
})
