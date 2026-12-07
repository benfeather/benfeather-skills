// The spawner: a process runs under the cap its admission's engines declared, inside that admission
// only while it is held; and a GPU wait inside a run holding the checkout lease sets it down when
// the caller holds that lease itself, but is refused for a lease a parent process handed down; and a
// run under a handed-down lease is refused once the admission that held it has ended.
import { expect, it, vi } from 'vitest'

import type { CheckoutLease } from '../src/admission-types.ts'
import { admit, enclosingAdmission, runAdmitted } from '../src/index.ts'
import { memoryReadable } from '../src/testing.ts'
import { caller, headless, scratch, type CallRun } from './admission-support.ts'

// The cap test skips where ps reads no memory (the Nix darwin sandbox)
const readable = memoryReadable()

/** A run of one engine, capped at `limitBytes`, inside `inside`. */
const capped = (inside: CallRun['inside'], limitBytes: number): CallRun => ({
  operation: 'agent run',
  engines: [{ render: 'headless', memory: { claimBytes: 1, limitBytes, setting: 'the test' } }],
  inside,
})

/** Holds a bit over 64 MB resident for half a second (two watchdog looks), then exits 0. */
const hog = [
  process.execPath,
  '-e',
  'const b = Buffer.alloc(80 * 2 ** 20, 1); await Bun.sleep(500)',
]

it.skipIf(!readable)(
  "runs a process under its admission's engine cap, so one past it fails MEMORY_LIMIT",
  async () => {
    const ws = scratch()
    // No systemd scope: the watchdog alone enforces the cap here.
    const env = { PATH: '' }
    const run = admit(ws, capped(caller(), 2 ** 20), (held) =>
      runAdmitted(held, hog, { cwd: ws.root, env }),
    )
    await expect(run).rejects.toMatchObject({ code: 'MEMORY_LIMIT' })
  },
)

it('runs the same process to its end under a cap it fits', async () => {
  const ws = scratch()
  const result = await admit(ws, capped(caller(), 2 ** 31), (held) =>
    runAdmitted(held, hog, { cwd: ws.root, env: { PATH: '' } }),
  )
  expect(result.exitCode).toBe(0)
})

it("runs a wrapper's command under no cap, though its engine claims one", async () => {
  const ws = scratch()
  const result = await admit(ws, capped(caller(), 2 ** 20), (held) =>
    runAdmitted(held, hog, { cwd: ws.root, env: { PATH: '' }, wrapper: true }),
  )
  expect(result.exitCode).toBe(0)
})

it('refuses to start a process in an admission whose launch has ended', async () => {
  const ws = scratch()
  const ended = await admit(ws, { ...capped(caller(), 2 ** 30), engines: [headless()] }, (held) =>
    Promise.resolve(held),
  )
  await expect(runAdmitted(ended, ['true'], { cwd: ws.root })).rejects.toMatchObject({
    code: 'INVALID_ARGUMENT',
    details: { instead: expect.stringMatching(/\S/u) as unknown },
  })
})

/** A checkout lease that counts its set-downs and take-backs. */
function countedLease(): CheckoutLease & { readonly moves: string[] } {
  const moves: string[] = []
  return {
    moves,
    setDown: () => {
      moves.push('down')
    },
    takeBack: () => {
      moves.push('back')
      return Promise.resolve()
    },
  }
}

const leaseTurn = (inside: CallRun['inside']): CallRun => ({
  operation: 'extension op',
  engines: [],
  inside,
})

const drawn: Omit<CallRun, 'inside'> = {
  operation: 'scene shot',
  render: 'gpu',
  engines: [],
}

it("waits for the GPU inside its own checkout lease's turn, setting that lease down meanwhile", async () => {
  const ws = scratch()
  const lease = countedLease()
  const root = caller({ rest: { checkout: lease } })
  const granted = await admit(ws, leaseTurn(root), (turn) =>
    admit(ws, { ...drawn, inside: turn }, (held) => Promise.resolve(held.granted.render)),
  )
  expect(granted).toBe('gpu')
  expect(lease.moves).toEqual(['down', 'back'])
})

it('refuses a GPU wait inside a checkout lease a parent process handed down (GPU_NOT_INHERITED)', async () => {
  const ws = scratch()
  const root = caller({ rest: { checkout: countedLease() } })
  const refused = admit(ws, leaseTurn(root), (turn) => {
    // A child process: its caller sees the turn only through its environment, and holds no lease.
    const child = caller({ env: { ...turn.env } as Record<string, string> })
    expect(enclosingAdmission(child)).toMatchObject({ lease: true, checkout: ws.root })
    return admit(ws, { ...drawn, inside: child }, () => Promise.resolve())
  })
  await expect(refused).rejects.toMatchObject({ code: 'GPU_NOT_INHERITED' })
})

it('refuses a run under an inherited checkout lease once the admission that handed it down has ended (INVALID_ARGUMENT)', async () => {
  const ws = scratch()
  const root = caller({ rest: { checkout: countedLease() } })
  const handed = await admit(ws, leaseTurn(root), (turn) => {
    const child = caller({ env: { ...turn.env } as Record<string, string> })
    expect(enclosingAdmission(child)).toMatchObject({ lease: true })
    return Promise.resolve(child.env)
  })
  const child = caller({ env: handed as Record<string, string>, rest: { inheritsLease: true } })
  expect(enclosingAdmission(child)).toBeUndefined()
  const launch = vi.fn<() => Promise<void>>(() => Promise.resolve())
  await expect(admit(ws, leaseTurn(child), launch)).rejects.toMatchObject({
    code: 'INVALID_ARGUMENT',
  })
  expect(launch).not.toHaveBeenCalled()
})

it('admits a run under an inherited checkout lease while the admission that handed it down holds it', async () => {
  const ws = scratch()
  const root = caller({ rest: { checkout: countedLease() } })
  const ran = await admit(ws, leaseTurn(root), (turn) => {
    const child = caller({
      env: { ...turn.env } as Record<string, string>,
      rest: { inheritsLease: true },
    })
    return admit(ws, leaseTurn(child), () => Promise.resolve('ran'))
  })
  expect(ran).toBe('ran')
})
