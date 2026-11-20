import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { requireXvfb, startDisplay } from '../src/gui-display.ts'
import { guiCommand, superviseGui } from '../src/gui-worker.ts'
import type { GuiRequest } from '../src/gui.ts'
import { fakeBlender, freePort } from './fake.ts'

/** A scratch folder for one test's files. */
const scratch = () => mkdtempSync(join(tmpdir(), 'blender-dev-tests', 'display-'))

/** An environment with the stand-in Xvfb beside `blender` first on PATH. */
const withFakes = (blender: string, extra: Readonly<Record<string, string>> = {}) => ({
  ...process.env,
  PATH: `${dirname(blender)}:${process.env['PATH'] ?? ''}`,
  ...extra,
})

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

describe('the private display', () => {
  it('names the display Xvfb gives, with Wayland emptied, not unset', async () => {
    const dir = scratch()
    const display = await startDisplay(withFakes(fakeBlender()), join(dir, 'xvfb.log'))
    expect(display.env).toMatchObject({ DISPLAY: ':99', WAYLAND_DISPLAY: '' })
    display.stop()
  })

  it('fails DISPLAY_UNAVAILABLE when Xvfb names none or is missing', async () => {
    const env = withFakes(fakeBlender(), { FAKE_XVFB: 'fail' })
    await expect(startDisplay(env, join(scratch(), 'xvfb.log'))).rejects.toMatchObject({
      code: 'DISPLAY_UNAVAILABLE',
    })
    expect(() => {
      requireXvfb({ PATH: '' })
    }).toThrow(/Xvfb is not on PATH/u)
  })
})

describe('the GUI supervisor', () => {
  it('draws with Vulkan off the desktop, logs at info, and not Vulkan on it', async () => {
    const base = await request('blender', scratch())
    expect(guiCommand(base)).toEqual(expect.arrayContaining(['--gpu-backend', '--log-level']))
    expect(guiCommand({ ...base, desktop: true })).not.toContain('--gpu-backend')
  })

  it('answers in the status file when the display fails, and runs Blender until it exits', async () => {
    const blender = fakeBlender()
    vi.stubEnv('PATH', withFakes(blender).PATH)
    vi.stubEnv('BLENDER_DEV_GUI_MEMORY_GB', '0')
    vi.stubEnv('FAKE_XVFB', 'fail')
    const failed = await request(blender, scratch())
    expect(await superviseGui(failed)).toBe(1)
    expect(JSON.parse(readFileSync(failed.status, 'utf8'))).toMatchObject({
      state: 'failed',
      error: 'DISPLAY_UNAVAILABLE',
    })

    vi.stubEnv('FAKE_XVFB', '')
    vi.stubEnv('FAKE_GUI_MODE', 'exit')
    const exits = await request(blender, scratch())
    expect(await superviseGui(exits)).toBe(1)
    expect(existsSync(exits.marker)).toBe(true)
    expect(readFileSync(exits.log, 'utf8')).toMatch(/Unable to open a display/u)
  })
})
