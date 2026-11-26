import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it, vi } from 'vitest'

import { gpuSize, parseCardMemory, runVramBytes } from '../src/gpu-pool.ts'
import { gpuPool, poolStatus, type Caller, type SlotHolder } from '../src/index.ts'
import { processIdentity } from '../src/process-identity.ts'
import { caller, hold, type Holding } from './admission-support.ts'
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

/** A root caller sizing the GPU lease by the process's GODOT_DEV_GPU_SLOTS, waiting `waitMs`. */
const root = (waitMs: number): Caller => ({
  ...caller({ rest: { waitMs } }),
  env: { ...process.env },
})

/** A turn on the GPU for `operation`, held until released: the whole lease when timed. */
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
    readsImport: false,
    queue: 'wait',
    inside: root(options.waitMs ?? 60_000),
  })

/** A picture run that holds its slot until released. */
const holdPicture = (ws: ReturnType<typeof repo>): Holding => turn(ws, 'scene shot')

/** A picture's turn that takes a free slot or fails at once. */
const tryPicture = (ws: ReturnType<typeof repo>): Holding => turn(ws, 'scene shot', { waitMs: 0 })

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
  const written = JSON.parse(readFileSync(join(holders, String(file)), 'utf8')) as SlotHolder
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
    await expect(tryPicture(ws).ready).rejects.toMatchObject({ code: 'RESOURCE_BUSY' })
  expect(poolStatus(gpuPool()).held).toBe(1)
  await held.release()
})
