// The waits of godot-cli that a file ends go on as it changes: their timers stand still, so nothing
// else ends one.
import { join } from 'node:path'

import { watchReady } from '@benfeather-skills/engine-runtime/testing'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { useFixtures } from '../support/fixtures.ts'
import { useFolders } from '../support/temp-folders.ts'
import { contextOf, waits } from '../support/waits.ts'

const fixture = useFixtures()
const folder = useFolders('waits-wake-')

beforeEach(() => {
  const home = folder()
  vi.stubEnv('HOME', home)
  vi.stubEnv('XDG_DATA_HOME', join(home, 'data'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

it.each(waits)('%s goes on at once', async (_what, begin) => {
  const { ws } = fixture({ 'game/a.gd': 'class_name LootNumbers\nextends Resource\n' })
  const waiting = begin(contextOf(ws))
  await watchReady(waiting.folder)
  waiting.end()
  await expect(waiting.done).resolves.not.toThrow()
})
