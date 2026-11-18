import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { poolReport, type Workspace } from 'dev-runtime'
import { describe, expect, it } from 'vitest'

import { checkout } from '../src/checkout.ts'
import { launchGui } from '../src/gui.ts'
import { blenderPool } from '../src/limits.ts'
import { fakeBlender, session } from './fake.ts'

/** The pool's holders and how many slots they hold, as doctor reports them. */
const pool = (ws: Workspace) =>
  poolReport(ws, blenderPool(ws)) as { held: number; holders: readonly object[] }

/** Resolves once `ready` holds, polling, or fails after ten seconds. */
async function until(ready: () => boolean): Promise<void> {
  for (let i = 0; i < 1000 && !ready(); i++) await Bun.sleep(10)
  expect(ready()).toBe(true)
}

describe('GUI Blender', () => {
  it('holds a slot of the pool while it is open, and gives it back when it quits', async () => {
    const base = session(fakeBlender())
    const started = join(base.cwd, 'started')
    const stop = join(base.cwd, 'stop')
    const s = { ...base, env: { ...base.env, FAKE_GUI_STARTED: started, FAKE_GUI_STOP: stop } }
    const ws = checkout(s.cwd)
    expect((await launchGui(s, ws, 'scene.blend')) as object).toMatchObject({
      state: 'running',
      file: join(s.cwd, 'scene.blend'),
    })
    await until(() => existsSync(started))
    expect(pool(ws).holders).toMatchObject([{ operation: 'blender-dev gui' }])
    writeFileSync(stop, '')
    await until(() => pool(ws).held === 0)
  })
})
