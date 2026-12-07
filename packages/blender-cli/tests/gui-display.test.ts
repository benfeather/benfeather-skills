import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { requireXvfb, startDisplay } from '../src/gui-display.ts'
import { fakeBlender, scratch, withFakes } from './fake.ts'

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
    expect(() => {
      requireXvfb({})
    }).toThrow(/Xvfb is not on PATH/u)
  })

  it('fails DISPLAY_UNAVAILABLE when Xvfb names none in time', async () => {
    const env = withFakes(fakeBlender(), { FAKE_XVFB: 'hang' })
    await expect(startDisplay(env, join(scratch(), 'xvfb.log'), 50)).rejects.toMatchObject({
      code: 'DISPLAY_UNAVAILABLE',
    })
  })
})
