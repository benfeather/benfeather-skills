// A watch that breaks as it runs, as one does when the system's watches run out: it is closed, and
// the wait goes on by its timer.
import type * as Fs from 'node:fs'

import { expect, it, vi } from 'vitest'

import { nextLook } from '../src/next-look.ts'

const watcher = vi.hoisted(() => ({ fail: () => {}, closed: false }))
vi.mock('node:fs', async (load) => ({
  ...(await load<typeof Fs>()),
  watch: () => ({
    on: (_event: string, heard: () => void) => {
      watcher.fail = heard
    },
    close: () => {
      watcher.closed = true
    },
  }),
}))

it('a wait whose watch breaks closes it and still looks again', async () => {
  using looks = nextLook({ slowestMs: 10, watched: [{ folder: '/', wakes: () => true }] })
  const again = looks.again()
  watcher.fail()
  expect(watcher.closed).toBe(true)
  await expect(again).resolves.toBeUndefined()
})
