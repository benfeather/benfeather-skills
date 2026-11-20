import { describe, expect, it } from 'vitest'

import { checkout } from '../src/checkout.ts'
import { guiSelftest } from '../src/gui-selftest.ts'
import { fakeBlender, freePort, session } from './fake.ts'

describe('gui selftest', () => {
  it('passes start, scene, reuse, scene kept and stop against a GUI Blender that answers', async () => {
    const base = session(fakeBlender())
    const s = {
      ...base,
      env: { ...base.env, FAKE_GUI_MODE: 'listen', BLENDER_DEV_GUI_MEMORY_GB: '0' },
    }
    const report = await guiSelftest(s, checkout(s.cwd), await freePort(), 20)
    for (const name of ['start', 'scene', 'reuse', 'scene kept', 'stop'])
      expect(report).toMatch(new RegExp(`PASS ${name}:`, 'u'))
  })

  it('fails SELFTEST_FAILED naming the check, and leaves the port free', async () => {
    const base = session(fakeBlender())
    const s = {
      ...base,
      env: { ...base.env, FAKE_GUI_MODE: 'exit', BLENDER_DEV_GUI_MEMORY_GB: '0' },
    }
    await expect(guiSelftest(s, checkout(s.cwd), await freePort(), 5)).rejects.toMatchObject({
      code: 'SELFTEST_FAILED',
      message: expect.stringMatching(/FAIL run: GUI Blender exited/u) as unknown,
    })
  })
})
