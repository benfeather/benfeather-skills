// A module loaded anew, whose coverage outlasts it.
import { expect, it } from 'vitest'

import { freshLoad } from '../src/fresh-load.ts'

it('loads a module anew each time, over what the test mocks of its imports', async () => {
  const load = () => import('../src/waits.ts')
  const first = await freshLoad(load)
  expect(await load()).toBe(first)
  expect(await freshLoad(load)).not.toBe(first)
})

it('keeps a load once a later one has replaced it, which Bun would collect', async () => {
  const load = async () => new WeakRef(await freshLoad(() => import('../src/waits.ts')))
  const replaced = await load()
  await load()
  Bun.gc(true)
  expect(replaced.deref()).toBeDefined()
})
