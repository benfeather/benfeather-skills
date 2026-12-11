import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it, vi } from 'vitest'

import { checkout } from '../src/checkout.ts'
import { disown, own, ownedOn } from '../src/gui-owned.ts'
import { launchGui } from '../src/gui.ts'
import { freePort, guiSession as gui, replyOn, ownedRecord, userSession } from './fake.ts'

const servers: Awaited<ReturnType<typeof replyOn>>[] = []

afterEach(() => {
  vi.useRealTimers()
  for (const server of servers.splice(0)) server.close()
})

// Blender's macOS app, which findBlender falls back to past $BLENDER and PATH.
const macBlender = existsSync('/Applications/Blender.app/Contents/MacOS/Blender')

it.skipIf(macBlender)('fails BLENDER_NOT_FOUND without Blender', async () => {
  const s = gui('listen')
  const port = await freePort()
  const none = { ...s, env: { ...s.env, BLENDER: join(s.cwd, 'no-blender'), PATH: '' } }
  await expect(launchGui(none, checkout(s.cwd), { port, timeoutS: 2 })).rejects.toMatchObject({
    code: 'BLENDER_NOT_FOUND',
  })
})

it("reuses, not owning, a session that isn't the one another call is starting", async () => {
  const s = gui('listen')
  const port = await freePort()
  const request = join(s.cwd, 'request.json')
  writeFileSync(request, JSON.stringify({ status: join(s.cwd, 'status.json') }))
  own(s.env, ownedRecord(port, process.pid, { request }))
  servers.push(await replyOn(port, userSession))
  expect(await launchGui(s, checkout(s.cwd), { port, timeoutS: 5 })).toMatchObject({
    reused: true,
    owned: false,
  })
  await disown(s.env, ownedOn(s.env, port)!)
})

it('says so when its log is gone', async () => {
  // The call's deadline is on Date's clock, held still until the log is gone: a slow start can't
  // reach it first.
  vi.useFakeTimers({ toFake: ['Date'] })
  const s = gui('hang')
  const port = await freePort()
  const launched = launchGui(s, checkout(s.cwd), { port, timeoutS: 1 })
  // Blender has its log open once it says it hangs there.
  let log = ''
  while (!(existsSync(log) && readFileSync(log, 'utf8').includes('hanging'))) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
    await Bun.sleep(10)
    log = ownedOn(s.env, port)?.log ?? ''
  }
  rmSync(log)
  vi.setSystemTime(Date.now() + 2000)
  await expect(launched).rejects.toMatchObject({
    message: expect.stringMatching(/\(the log is empty\)/u) as unknown,
  })
})
