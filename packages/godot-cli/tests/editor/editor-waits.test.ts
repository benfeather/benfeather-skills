// How godot-cli waits on an editor it opened or closes, with the process table stood in for: a new
// editor that exits before each milestone, one that never registers, and one that survives SIGKILL.
import { alive, ToolError, ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import type { Context } from '../../src/core/operations.ts'
import type { ManagedProcess } from '../../src/editor/processes.ts'
import {
  awaitAnswer,
  awaitFirstScan,
  awaitRegistration,
  quitEditors,
} from '../../src/editor/wait.ts'
import { useFixtures } from '../support/fixtures.ts'

vi.mock(import('@benfeather-skills/engine-runtime'), async (original) => ({
  ...(await original()),
  alive: vi.fn<() => boolean>(() => true),
}))

vi.mock(import('../../src/mcp/mcp.ts'), async (original) => ({
  ...(await original()),
  godotCall: vi.fn<() => Promise<never>>(() =>
    Promise.reject(new ToolError('AUTH_FAILED', 'auth timeout')),
  ),
}))

const fixture = useFixtures()

beforeEach(() => {
  vi.spyOn(Bun, 'sleep').mockResolvedValue(undefined)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.mocked(alive).mockReturnValue(true)
})

/**
 * A checkout no editor has registered for or scanned, and the new editor's launcher.
 * @returns A checkout no editor has registered for or scanned, and the new editor's launcher.
 */
function opening(): { ctx: Context; launcher: ManagedProcess } {
  const f = fixture({ 'project.godot': '[application]\n' })
  const ctx: Context = { ws: f.ws, env: ownEnv(), signal: new AbortController().signal }
  // A pid no process holds, so no signal reaches a real one.
  const gone = Bun.spawnSync(['true']).pid
  const launcher = {
    name: 'editor',
    pid: gone,
    identity: 'x',
    command: [],
    log: 'editor.log',
    state: 'running',
  }
  return { ctx, launcher }
}

it('a new editor that exits before it registers, scans or answers is named as gone', async () => {
  const { ctx, launcher } = opening()
  vi.mocked(alive).mockReturnValue(false)
  const later = Date.now() + 60_000
  const exited = { code: 'EDITOR_EXITED', details: { log: 'editor.log' } }
  await expect(awaitRegistration(ctx, [], launcher, later)).rejects.toMatchObject(exited)
  await expect(awaitFirstScan(ctx, launcher, 0, later)).rejects.toMatchObject(exited)
  await expect(awaitAnswer(ctx, launcher, later)).rejects.toMatchObject(exited)
})

it('a new editor still running past the deadline has not registered, and its first scan stops waiting', async () => {
  const { ctx, launcher } = opening()
  const soon = Date.now() + 20
  await expect(awaitFirstScan(ctx, launcher, 0, soon)).resolves.toBeUndefined()
  await expect(awaitRegistration(ctx, [], launcher, soon)).rejects.toMatchObject({
    code: 'EDITOR_TIMEOUT',
  })
})

it('a new editor that answers no call by its deadline is named as still running, with the last failure', async () => {
  const { ctx, launcher } = opening()
  await expect(awaitAnswer(ctx, launcher, Date.now())).rejects.toMatchObject({
    code: 'EDITOR_NOT_READY',
    message: expect.stringMatching(/still running.*auth timeout/u) as unknown,
    details: { tries: 1 },
  })
})

it('an editor that survives SIGKILL fails the stop', async () => {
  const { ctx, launcher } = opening()
  await expect(quitEditors(ctx, [launcher.pid], 0)).rejects.toMatchObject({
    code: 'EDITOR_STOP_FAILED',
  })
})
