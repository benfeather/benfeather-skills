import { Job, processIdentity } from '@benfeather-skills/engine-runtime'
import { describe, expect, it } from 'vitest'

import { checkout } from '../src/checkout.ts'
import { doctor } from '../src/doctor.ts'
import { own, ownedOn } from '../src/gui-owned.ts'
import { stopGui } from '../src/gui-process.ts'
import { launchGui } from '../src/gui.ts'
import { freePort, guiSession, replyOn } from './fake.ts'

/**
 * Doctor's gui section for `port`.
 * @param s - The GUI session doctor reports on.
 * @param port - The port the add-on is asked on.
 * @returns The gui section.
 */
async function guiReport(s: ReturnType<typeof guiSession>, port: number) {
  return (await doctor(s, checkout(s.cwd), port)).gui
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

  it('names a GUI Blender blender-dev started whose Blender has not yet started by no pid', async () => {
    const s = guiSession('listen')
    const port = await freePort()
    const supervisor = Bun.spawn(['sleep', '30'])
    try {
      own(s.env, {
        version: 1,
        port,
        supervisor: supervisor.pid,
        supervisorIdentity: processIdentity(supervisor.pid),
        pid: null,
        identity: null,
        unit: null,
        caller: process.pid,
        callerIdentity: processIdentity(process.pid),
        checkout: '/',
        file: null,
        request: '/nonexistent/request.json',
        log: '/dev/null',
        startedAt: new Date().toISOString(),
      })
      expect(await guiReport(s, port)).toMatchObject({ started: [{ port, pid: null }] })
    } finally {
      supervisor.kill('SIGKILL')
      await supervisor.exited
    }
  })
})

describe('doctor', () => {
  it("reports a missing Blender, a run's unset memory limit, and a port that answers as something else", async () => {
    const s = guiSession('listen', {
      BLENDER: '/nonexistent/blender',
      PATH: '',
      BLENDER_DEV_MEMORY_GB: '0',
    })
    const port = await freePort()
    const server = await replyOn(port, 'not the add-on')
    try {
      const report = await doctor(s, checkout(s.cwd), port)
      expect(report).toMatchObject({
        blender: { error: 'BLENDER_NOT_FOUND' },
        memory: { processLimitGB: null },
        gui: {
          reachable: false,
          reason: expect.stringMatching(/doesn't answer as the MCP add-on/u),
        },
      })
    } finally {
      server.close()
    }
  })

  it("lists the checkout's running jobs", async () => {
    const s = guiSession('listen')
    const ws = checkout(s.cwd)
    const job = new Job(ws, 'blender-dev run', {})
    try {
      const report = await doctor(s, ws, await freePort())
      expect(report).toMatchObject({ jobs: [{ id: job.record.id, operation: 'blender-dev run' }] })
    } finally {
      job.finish('passed', null)
    }
  })
})
