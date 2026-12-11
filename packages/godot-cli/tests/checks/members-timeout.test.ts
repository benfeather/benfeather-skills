// The member check's compile is the engine's second type-check run; one that times out fails the
// check, rather than passing on output cut short. A real timeout takes the engine's two minutes.
import { afterEach, expect, vi } from 'vitest'

import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { fakeEngine } from '../support/fake-engine.ts'
import { inNamespace, useFixtures } from '../support/fixtures.ts'

await loadOperations()

vi.mock(import('../../src/core/environment.ts'), async (original) => {
  const actual = await original()
  let typeChecks = 0
  return {
    ...actual,
    engine: async (...args: Parameters<typeof actual.engine>) => {
      const result = await actual.engine(...args)
      const typeCheck = args[1].includes('res://godot_cli_tools/type_check.gd')
      if (typeCheck) typeChecks += 1
      return typeCheck && typeChecks === 2 ? { ...result, timedOut: true } : result
    },
  }
})

const setup = useFixtures()
afterEach(() => {
  vi.unstubAllEnvs()
})

inNamespace('check types fails when its member check times out', async () => {
  const f = setup({
    'project.godot': '[application]\n',
    'game/base.gd': 'class_name Base\nextends Node\n',
    'fresh_cache.cfg': '',
  })
  vi.stubEnv('GODOT', fakeEngine(f.ws.root))
  const result = await execute('check types', { files: ['game/base.gd'] }, f.ws.root)
  expect(result.error?.code).toBe('PROCESS_TIMEOUT')
})
