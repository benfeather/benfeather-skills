// The same waits where the system's file watch says nothing: each still goes on, on its timer.
import { join } from 'node:path'

import { nextLook } from '@benfeather-skills/engine-runtime'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { useFixtures } from '../support/fixtures.ts'
import { useFolders } from '../support/temp-folders.ts'
import { contextOf, waits } from '../support/waits.ts'

vi.mock(import('@benfeather-skills/engine-runtime'), async (original) => {
  const own = await original()
  return {
    ...own,
    nextLook: vi.fn<typeof nextLook>((options) => own.nextLook({ ...options, watched: [] })),
  }
})

const fixture = useFixtures()
const folder = useFolders('waits-unwatched-')

beforeEach(() => {
  const home = folder()
  vi.stubEnv('HOME', home)
  vi.stubEnv('XDG_DATA_HOME', join(home, 'data'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})

it.each(waits)('%s goes on without a watch', async (_what, begin) => {
  const { ws } = fixture({ 'game/a.gd': 'class_name LootNumbers\nextends Resource\n' })
  const waiting = begin(contextOf(ws))
  expect(nextLook).toHaveBeenCalled()
  waiting.end()
  await expect(waiting.done).resolves.not.toThrow()
})
