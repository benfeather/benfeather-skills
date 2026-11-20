// play on a checkout that landed branches without an import.
import { afterEach, expect, it } from 'vitest'

import { execute } from '../../src/core/operations.ts'
import '../../src/registry.ts'
import { cache, fakeEngine } from '../support/fake-engine.ts'
import { fixture, isolation } from '../support/fixtures.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

it.skipIf(!isolation)(
  'play imports a class cache that landed branches left stale before it starts the game',
  async () => {
    // Without the import, every script naming HivePlanner fails to compile: a blank screen.
    const f = fixture({ 'project.godot': '[application]\n', 'a.gd': 'class_name HivePlanner\n' })
    cleanup.push(f.close)
    f.write('fresh_cache.cfg', cache([['HivePlanner', 'a.gd']]))
    process.env['GODOT'] = fakeEngine(f.ws.root)
    cleanup.push(() => {
      delete process.env['GODOT']
    })
    const played = await execute('play', {}, f.ws.root)
    await execute('process stop', { name: 'play' }, f.ws.root)
    expect(played.data).toMatchObject({
      name: 'play',
      importCache: { imported: true, classes: ['HivePlanner'] },
    })
    expect(played.jobId).not.toBeNull()
  },
  60_000,
)
