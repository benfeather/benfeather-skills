import { processIdentity } from '@benfeather-skills/engine-runtime'
import { describe, expect, it } from 'vitest'

import { checkout } from '../src/checkout.ts'
import { doctor } from '../src/doctor.ts'
import { own, ownedOn } from '../src/gui-owned.ts'
import { stopGui } from '../src/gui-process.ts'
import { launchGui } from '../src/gui.ts'
import { freePort, guiSession } from './fake.ts'

/** Doctor's gui section for `port`. */
async function guiReport(s: ReturnType<typeof guiSession>, port: number) {
  return ((await doctor(s, checkout(s.cwd), port)) as { gui: object }).gui
}

describe('doctor and GUI Blender', () => {
  it('says whether a session answers on the port, and whose it is', async () => {
    const s = guiSession('listen')
    const port = await freePort()
    expect(await guiReport(s, port)).toMatchObject({ reachable: false })
    try {
      await launchGui(s, checkout(s.cwd), { port, timeoutS: 20 })
      expect(await guiReport(s, port)).toMatchObject({
        reachable: true,
        owned: true,
        started: [{ port }],
      })
    } finally {
      await stopGui(s, port)
    }
  })

  it('forgets the record of a GUI Blender that has exited, as its doc says', async () => {
    const s = guiSession('listen')
    const port = await freePort()
    const gone = Bun.spawnSync(['true']).pid
    own(s.env, {
      version: 1,
      port,
      supervisor: gone,
      supervisorIdentity: processIdentity(gone),
      pid: null,
      identity: null,
      unit: null,
      caller: gone,
      callerIdentity: processIdentity(gone),
      checkout: '/',
      file: null,
      request: '/nonexistent/request.json',
      log: '/dev/null',
      startedAt: new Date().toISOString(),
    })
    expect(await guiReport(s, port)).toMatchObject({ started: [] })
    expect(ownedOn(s.env, port)).toBeNull()
  })
})
