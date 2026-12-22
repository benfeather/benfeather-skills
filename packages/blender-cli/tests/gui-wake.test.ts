// A `gui` call goes on as its Blender writes its status, its timers standing still, and on its timer
// where the system's file watch says nothing.
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { nextLook, readJson } from '@benfeather-skills/engine-runtime'
import { watchReady } from '@benfeather-skills/engine-runtime/testing'
import { afterEach, expect, it, vi } from 'vitest'

import { checkout } from '../src/checkout.ts'
import { stopGui } from '../src/gui-process.ts'
import { launchGui } from '../src/gui.ts'
import { freePort, guiSession, replyOn } from './fake.ts'
import { reported, startAt, unhurriedS } from './gui-deadline.ts'

vi.mock(import('@benfeather-skills/engine-runtime'), async (original) => {
  const own = await original()
  return {
    ...own,
    nextLook: vi.fn<typeof nextLook>(own.nextLook),
  }
})

afterEach(() => {
  vi.useRealTimers()
})

/**
 * Starts a GUI Blender that says it listens before anything answers on its port, then has it answer.
 * @returns The session, its port, the status file, the call, and what ends the reply.
 */
async function answering() {
  const s = guiSession('deaf')
  const port = await freePort()
  const launched = launchGui(s, checkout(s.cwd), { port, timeoutS: unhurriedS })
  const { request } = await startAt(s, port, reported)
  const { status } = readJson<{ status: string }>(request)
  const { pid } = readJson<{ pid: number }>(status)
  const result = { pid, file: '', objects: 3, version: '5.1.1' }
  const server = await replyOn(port, `${JSON.stringify({ status: 'ok', result })}\0`)
  return { s, port, pid, status, launched, server }
}

it('a gui call goes on as its status file changes', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const { s, port, pid, status, launched, server } = await answering()
  await watchReady(dirname(status))
  writeFileSync(status, readFileSync(status))
  expect(await launched).toMatchObject({ pid })
  vi.useRealTimers()
  await stopGui(s, port)
  server.close()
})

it('a gui call goes on without a watch', async () => {
  const own = vi.mocked(nextLook).getMockImplementation()
  vi.mocked(nextLook).mockImplementation((options) => own!({ ...options, watched: [] }))
  const { s, port, pid, launched, server } = await answering()
  expect(await launched).toMatchObject({ pid })
  await stopGui(s, port)
  server.close()
})
