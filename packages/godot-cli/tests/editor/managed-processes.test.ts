// The processes godot-cli keeps running in a checkout: one of each name at a time, and a stop that
// says so when its process outlives SIGTERM.
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { processIdentity, ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it, vi } from 'vitest'

import type { Context } from '../../src/core/operations.ts'
import { startProcess, stopProcess } from '../../src/editor/processes.ts'
import { defined, useFixtures } from '../support/fixtures.ts'

const fixture = useFixtures()

afterEach(() => {
  vi.restoreAllMocks()
})

/**
 * A checkout whose `editor` record names `pid` as running.
 * @param pid - The process ID.
 * @returns A checkout whose `editor` record names `pid` as running.
 */
function recorded(pid: number): Context {
  const f = fixture({ 'project.godot': '[application]\n' })
  const directory = join(f.ws.state, 'processes')
  mkdirSync(directory, { recursive: true })
  const record = {
    name: 'editor',
    pid,
    identity: processIdentity(pid),
    command: [],
    log: '',
    state: 'running',
  }
  writeFileSync(join(directory, 'editor.json'), JSON.stringify(record))
  return { ws: f.ws, env: ownEnv(), signal: new AbortController().signal }
}

it('a second process of a name still running is refused', () => {
  const ctx = recorded(process.pid)
  expect(() => startProcess(ctx, 'editor', ['true'])).toThrow(
    expect.objectContaining({ code: 'PROCESS_ALREADY_RUNNING' }),
  )
})

it('a process that outlives SIGTERM is still running, retryably', async () => {
  // An ignored signal stays ignored across exec; the line says the trap is set.
  const stubborn = spawn('sh', ['-c', 'trap "" TERM; echo ready; exec sleep 600'], {
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  try {
    const pid = defined(stubborn.pid)
    await new Promise((resolve) => {
      stubborn.stdout.once('data', resolve)
    })
    const ctx = recorded(pid)
    vi.spyOn(Bun, 'sleep').mockResolvedValue(undefined)
    await expect(stopProcess(ctx, 'editor')).rejects.toMatchObject({
      code: 'PROCESS_STOP_PENDING',
      retryable: true,
    })
  } finally {
    stubborn.kill('SIGKILL')
  }
})
