import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { gib, memoryPool, poolStatus } from '@benfeather-skills/engine-runtime'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { GuiRequest } from '../src/gui-request.ts'
import { guiCommand, superviseGui } from '../src/gui-worker.ts'
import { fakeBlender, freePort, scratch, withFakes } from './fake.ts'
import { testMachine } from './held.ts'

/** A supervisor request for the fake Blender `blender` on a free port, its files in `dir`. */
async function request(blender: string, dir: string): Promise<GuiRequest> {
  return {
    cwd: dir,
    blender,
    port: await freePort(),
    status: join(dir, 'status.json'),
    marker: join(dir, 'started.json'),
    log: join(dir, 'gui.log'),
  }
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('the GUI supervisor', () => {
  it('draws with Vulkan on the private display, logs at info, and not Vulkan on a native one', async () => {
    const base = await request('blender', scratch())
    expect(guiCommand(base)).toEqual(expect.arrayContaining(['--gpu-backend', '--log-level']))
    expect(guiCommand({ ...base, nativeDisplay: true })).not.toContain('--gpu-backend')
  })

  it('answers in the status file when the display fails, and runs Blender until it exits', async () => {
    const blender = fakeBlender()
    vi.stubEnv('PATH', withFakes(blender)['PATH'])
    vi.stubEnv('BLENDER_DEV_GUI_MEMORY_GB', '1')
    vi.stubEnv('FAKE_XVFB', 'fail')
    const failed = await request(blender, scratch())
    expect(await superviseGui(failed, testMachine())).toBe(1)
    expect(JSON.parse(readFileSync(failed.status, 'utf8'))).toMatchObject({
      state: 'failed',
      error: 'DISPLAY_UNAVAILABLE',
    })

    vi.stubEnv('FAKE_XVFB', '')
    vi.stubEnv('FAKE_GUI_MODE', 'exit')
    const exits = await request(blender, scratch())
    expect(await superviseGui(exits, testMachine())).toBe(1)
    expect(existsSync(exits.marker)).toBe(true)
    expect(readFileSync(exits.log, 'utf8')).toMatch(/Unable to open a display/u)
  })

  it("passes its claim of the machine's engine memory to Blender, which holds it until it quits", async () => {
    const blender = fakeBlender()
    vi.stubEnv('PATH', withFakes(blender)['PATH'])
    vi.stubEnv('BLENDER_DEV_GUI_MEMORY_GB', '1')
    vi.stubEnv('GODOT_DEV_MEMORY_BUDGET_GB', '64')
    vi.stubEnv('FAKE_GUI_MODE', 'exit')
    const exits = await request(blender, scratch())
    expect(await superviseGui(exits, testMachine())).toBe(1)
    expect(readFileSync(exits.log, 'utf8')).toContain(
      `memory claim: ${String(gib)} held by Blender`,
    )
    expect(poolStatus(memoryPool()).held).toBe(0)
  })

  it('answers a refusal before Blender starts in the status file', async () => {
    const blender = fakeBlender()
    vi.stubEnv('PATH', withFakes(blender)['PATH'])
    vi.stubEnv('BLENDER_DEV_MEMORY_FLOOR_GB', '64')
    const refused = await request(blender, scratch())
    expect(await superviseGui(refused, testMachine())).toBe(1)
    expect(existsSync(refused.marker)).toBe(false)
    expect(JSON.parse(readFileSync(refused.status, 'utf8'))).toMatchObject({
      state: 'failed',
      error: 'MEMORY_FLOOR_UNREACHABLE',
    })
  })
})
