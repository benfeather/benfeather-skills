import { mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { newOwner, readOwner } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it, vi } from 'vitest'

import { claim } from '../../src/core/claim.ts'
import { withTurn } from '../../src/core/engine-admission.ts'
import { lease, leaseHolder } from '../../src/core/locks.ts'
import { headlessEngine, holdAdmission, rootContext } from '../support/admissions.ts'
import { fixture } from '../support/fixtures.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})
function setup() {
  const f = fixture()
  cleanup.push(f.close)
  return f
}

it('a lease set down frees the checkout and is taken back under its owner; a handed-over one is never set down', async () => {
  const f = fixture()
  cleanup.push(f.close)
  const directory = join(f.ws.state, 'locks/workspace')
  const outer = await claim(directory, 'merge')
  const token = readOwner(directory)?.token
  outer.setDown()
  expect(leaseHolder(directory)).toBeNull()
  const format = await lease(directory, 'format')
  format()
  await outer.takeBack()
  // Taking back a lease already held is a no-op.
  await outer.takeBack()
  expect(readOwner(directory)?.token).toBe(token)
  try {
    await withTurn(rootContext(f.ws, { checkout: outer }), { operation: 'merge' }, async (now) => {
      vi.stubEnv('ENGINE_RUNTIME_ADMISSION', now.env['ENGINE_RUNTIME_ADMISSION'])
      // A handed-over lease is the parent's: the child never lets it go.
      const inner = await claim(directory, 'scenario run')
      inner.setDown()
      await inner.takeBack()
      expect(readOwner(directory)?.token).toBe(token)
      inner.release()
      expect(readOwner(directory)?.token).toBe(token)
    })
  } finally {
    vi.unstubAllEnvs()
    outer.release()
  }
  expect(leaseHolder(directory)).toBeNull()
})

it('a lease taken back goes ahead of the line, waiting only for the holder, and says what idles meanwhile', async () => {
  const f = setup()
  const directory = join(f.ws.state, 'locks/workspace')
  const said = vi.spyOn(console, 'error').mockImplementation(() => {})
  // Every ticket joins in the same millisecond, so only the take-back's place orders them.
  const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now())
  try {
    // Taken with no wait, as outside a job: its take-back still waits out the holder.
    const drawn = await claim(directory, 'scenario run')
    drawn.setDown()
    const format = await lease(directory, 'format')
    const order: string[] = []
    const queued = (async () => {
      const done = await lease(directory, 'verify', undefined, 10_000)
      order.push('verify')
      done()
    })()
    await Bun.sleep(100)
    const back = (async () => {
      await drawn.takeBack({ meanwhile: 'the GPU it holds sits idle meanwhile' })
      order.push('scenario run')
      drawn.release()
    })()
    await Bun.sleep(100)
    format()
    await Promise.all([queued, back])
    expect(order).toEqual(['scenario run', 'verify'])
    expect(said.mock.calls.flat().join('\n')).toMatch(
      /scenario run: waiting up to \d+ s more for the checkout lease, which format .*; the GPU it holds sits idle meanwhile/u,
    )
  } finally {
    now.mockRestore()
    said.mockRestore()
  }
})

it('a take-back that outwaits its backstop fails naming the holder, rather than hang', async () => {
  const f = setup()
  const directory = join(f.ws.state, 'locks/workspace')
  const drawn = await claim(directory, 'scenario run')
  drawn.setDown()
  const holder = await lease(directory, 'verify')
  const said = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    const back = drawn.takeBack({ waitMs: 300 })
    await expect(back).rejects.toMatchObject({
      code: 'RESOURCE_BUSY',
      message: expect.stringMatching(
        /^scenario run took its turn on the machine but could not take its checkout lease back within 0.3 s: verify \(pid \d+, since .*\) holds the lease .*run scenario run again once it ends.*cancel one of the two/u,
      ) as unknown,
    })
    expect(readOwner(directory)?.command).toBe('verify')
  } finally {
    said.mockRestore()
    holder()
  }
})

it('inside an engine memory claim the lease is taken when free, and otherwise refused at once without queueing', async () => {
  const f = setup()
  const directory = join(f.ws.state, 'locks/workspace')
  const memory = await holdAdmission(f.ws, {
    operation: 'blender run',
    engines: headlessEngine(f.ws),
  })
  vi.stubEnv('ENGINE_RUNTIME_ADMISSION', memory.held.env['ENGINE_RUNTIME_ADMISSION'])
  mkdirSync(`${directory}.queue`, { recursive: true })
  try {
    const holder = await claim(directory, 'test', undefined, 3000)
    const started = performance.now()
    await expect(claim(directory, 'import', undefined, 3000)).rejects.toMatchObject({
      code: 'RESOURCE_BUSY',
      message: /memory claim/u,
    })
    expect(performance.now() - started).toBeLessThan(1500)
    expect(readdirSync(`${directory}.queue`)).toEqual([])
    holder.setDown()
    const other = await lease(directory, 'format')
    const back = performance.now()
    const refused = holder.takeBack({ waitMs: 3000 })
    await expect(refused).rejects.toMatchObject({ code: 'RESOURCE_BUSY' })
    await expect(refused).rejects.toThrow(/may not wait for the checkout lease/u)
    expect(performance.now() - back).toBeLessThan(1500)
    other()
  } finally {
    vi.unstubAllEnvs()
    await memory.release()
  }
})

it('a wait behind a dead holder whose recovery another waiter holds still ends at its deadline (#213)', async () => {
  const f = setup()
  const directory = join(f.ws.state, 'locks/workspace')
  mkdirSync(directory, { recursive: true })
  // A holder whose process is gone, and a recovery of it that another waiter holds and never ends.
  const dead = { ...newOwner('verify'), identity: 'gone' }
  writeFileSync(join(directory, 'owner.json'), JSON.stringify(dead))
  mkdirSync(`${directory}.recovering`)
  writeFileSync(join(`${directory}.recovering`, 'token'), 'another waiter')
  const started = performance.now()
  await expect(claim(directory, 'test', undefined, 300)).rejects.toMatchObject({
    code: 'RESOURCE_BUSY',
    message: /^test failed and did nothing: verify .*not freed within/u,
  })
  expect(performance.now() - started).toBeLessThan(3000)
})

it('inside an engine memory claim a free lease with launches queued for it is refused, naming the line', async () => {
  const f = setup()
  const directory = join(f.ws.state, 'locks/workspace')
  const memory = await holdAdmission(f.ws, {
    operation: 'blender run',
    engines: headlessEngine(f.ws),
  })
  vi.stubEnv('ENGINE_RUNTIME_ADMISSION', memory.held.env['ENGINE_RUNTIME_ADMISSION'])
  const line = `${directory}.queue`
  mkdirSync(line, { recursive: true })
  // A file in the line that is no waiter's ticket, and a live waiter's ticket.
  writeFileSync(join(line, '0-note.txt'), '')
  writeFileSync(join(line, '1-waiter.json'), JSON.stringify(newOwner('verify')))
  try {
    await expect(claim(directory, 'import')).rejects.toMatchObject({
      code: 'RESOURCE_BUSY',
      message: /other launches are queued for it/u,
      details: { heldBy: [] },
    })
  } finally {
    vi.unstubAllEnvs()
    await memory.release()
  }
})
