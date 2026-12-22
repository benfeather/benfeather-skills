// The wait for a new editor's first scan, against a bridge on a real socket: a scan under way, a
// session the editor drops as it loads, an editor that ends or never finishes.
import { join } from 'node:path'

import { ownEnv, processIdentity } from '@benfeather-skills/engine-runtime'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { godotDataRoot } from '../../src/core/godot-data.ts'
import type { Context } from '../../src/core/operations.ts'
import { awaitFirstScan } from '../../src/editor/first-scan.ts'
import type { ManagedProcess } from '../../src/editor/processes.ts'
import { serveBridge, type FakeReply } from '../support/fake-bridge.ts'
import { useFixtures } from '../support/fixtures.ts'
import { useFolders } from '../support/temp-folders.ts'

const fixture = useFixtures()
const folder = useFolders('first-scan-')
const cleanup: (() => void)[] = []

const idle = { success: true, was_scanning: false }
const scanning = { success: false, code: 'TIMEOUT', error: 'EditorFileSystem still scanning' }

beforeEach(() => {
  vi.spyOn(Bun, 'sleep').mockResolvedValue(undefined)
  const home = folder()
  vi.stubEnv('HOME', home)
  vi.stubEnv('XDG_DATA_HOME', join(home, 'data'))
})

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

/**
 * An editor, this process standing in for it, whose bridge gives each reply in turn, then the last
 * again, and the wait for its first scan.
 * @param replies - The replies.
 * @param launcherPid - The launcher's process, and the one waited on: the registry lists this one.
 * @param signal - Cancels the wait.
 * @returns How many calls the bridge took, and the wait up to a deadline.
 */
function opening(
  replies: readonly [FakeReply, ...FakeReply[]],
  launcherPid = process.pid,
  signal = new AbortController().signal,
): { asked: () => number; wait: (deadline: number) => Promise<void> } {
  const { ws } = fixture({ 'project.godot': '[application]\n' })
  const ctx: Context = { ws, env: ownEnv(), signal }
  const mac = process.platform === 'darwin'
  const entry = join(godotDataRoot(ownEnv()), 'godot-mcp-toolkit/entries/editor.json')
  const key = mac ? ws.root.toLowerCase() : ws.root
  let asked = 0
  cleanup.push(
    serveBridge({ pid: process.pid, key, entry }, () => {
      asked++
      return replies[Math.min(asked, replies.length) - 1] ?? replies[0]
    }),
  )
  const launcher: ManagedProcess = {
    name: 'editor',
    pid: launcherPid,
    identity: processIdentity(process.pid),
    command: [],
    log: 'editor.log',
    state: 'running',
  }
  return {
    asked: () => asked,
    wait: (deadline) => awaitFirstScan(ctx, launcher, launcherPid, deadline),
  }
}

const later = () => Date.now() + 60_000

it('returns at the first answer of an editor whose scan found nothing to update', async () => {
  const { asked, wait } = opening([idle])
  await wait(later())
  expect(asked()).toBe(1)
})

it('waits out a scan under way, a session the editor drops as it loads and a frame it garbles', async () => {
  const { asked, wait } = opening(['drop', 'noise', scanning, scanning, idle])
  await wait(later())
  expect(asked()).toBe(5)
})

it('an editor still scanning at the deadline is not ready, and one that ended is named as gone', async () => {
  await expect(opening([scanning]).wait(Date.now())).rejects.toMatchObject({
    code: 'EDITOR_NOT_READY',
    message: expect.stringContaining('still scanning'),
  })
  const gone = Bun.spawnSync(['true']).pid
  await expect(opening([scanning], gone).wait(later())).rejects.toMatchObject({
    code: 'EDITOR_EXITED',
    details: { log: 'editor.log' },
  })
})

it('a cancel ends the wait, though the editor never says its scan is over', async () => {
  const cancel = new AbortController()
  const { wait } = opening([scanning], process.pid, cancel.signal)
  const waited = wait(later())
  cancel.abort(new Error('cancelled'))
  await expect(waited).rejects.toThrow('cancelled')
  await expect(wait(later())).rejects.toThrow('cancelled')
})
