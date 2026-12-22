import { ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, expect } from 'vitest'

import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { fakeEngine } from '../support/fake-engine.ts'
import { inIsolation, restoreEnv, useFixtures, testLimitMs } from '../support/fixtures.ts'

await loadOperations()

const fixtures = useFixtures()
const before = ownEnv()['GODOT']
afterEach(() => {
  restoreEnv('GODOT', before)
})

inIsolation(
  "a scene command stops at its runner's first SCRIPT ERROR, naming it, as engine run does",
  async () => {
    const f = fixtures({ 'project.godot': '[application]\n', 'hangs_on_error.tres': '' })
    ownEnv()['GODOT'] = fakeEngine(f.ws.root)
    const timeout = 20
    const started = Date.now()
    const result = await execute(
      'scene clips',
      { scene: 'hangs_on_error.tres', timeout },
      f.ws.root,
    )
    expect(result.error?.code).toBe('SCENE_CLIPS_FAILED')
    expect(result.error?.message).toContain('SCRIPT ERROR: Trying to assign')
    expect((Date.now() - started) / 1000).toBeLessThan(timeout / 2)
  },
  testLimitMs,
)
