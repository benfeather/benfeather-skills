import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { processIdentity, ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, expect } from 'vitest'
import { z } from 'zod'

import { editorLspPort } from '../../src/core/editors.ts'
import { editorProject, editorWorktree } from '../support/editor-project.ts'
import { defined, poll, withProcfs } from '../support/fixtures.ts'
import { inProcess } from '../support/in-process.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

const onClose = (close: () => void) => {
  cleanup.push(close)
}

/**
 * The first port of the set a worktree's editor tries first, as ports.ts seeds it.
 * @param wt - The worktree.
 * @returns The first port of the set a worktree's editor tries first, as ports.ts seeds it.
 */
function seededSet(wt: string): number {
  return 6600 + (createHash('sha256').update(wt).digest().readUInt32BE(0) % 100) * 3
}

// What editor start gives: the ports it reserved.
const startedEditor = z.looseObject({
  started: z.looseObject({
    ports: z.looseObject({ debug: z.number(), dap: z.number(), lsp: z.number() }),
  }),
})

/**
 * The root a port reservation file names, or null when there is no such file.
 * @param path - The path.
 * @returns The root a port reservation file names, or null when there is no such file.
 */
function reservationRoot(path: string): string | null {
  return existsSync(path)
    ? z.looseObject({ root: z.string() }).parse(JSON.parse(readFileSync(path, 'utf8'))).root
    : null
}

withProcfs(
  "a worktree's editor skips a port set another editor has reserved before binding it, and a dead editor's reservation lapses",
  async () => {
    const { root, f } = editorProject(onClose)
    const wt = editorWorktree(root, 'side', onClose)
    const directory = join(defined(ownEnv()['ENGINE_RUNTIME_STATE_DIR']), 'editor-ports')
    mkdirSync(directory, { recursive: true })
    const first = seededSet(wt)
    // A live editor elsewhere that has reserved the set this worktree would try first, unbound yet.
    const other = join(directory, `${first}.json`)
    const live = { pid: process.pid, identity: processIdentity(process.pid), root: '/elsewhere' }
    writeFileSync(other, JSON.stringify(live))
    cleanup.push(() => {
      rmSync(other, { force: true })
    })
    const result = await inProcess(wt, 'editor start', { timeout: 20 }, f.env())
    expect(result.error).toBeNull()
    const { started } = startedEditor.parse(result.data)
    expect(started.ports.debug).not.toBe(first)
    const mine = join(directory, `${started.ports.debug}.json`)
    expect(JSON.parse(readFileSync(mine, 'utf8'))).toMatchObject({ root: wt })
    expect((await inProcess(wt, 'editor stop', { grace: 5 }, f.env())).error).toBeNull()
    expect(existsSync(mine)).toBe(false)
    expect(existsSync(other)).toBe(true)
    // Once the reserving process has gone, its set is free to take again.
    const gone = Bun.spawnSync(['true']).pid
    writeFileSync(other, JSON.stringify({ ...live, pid: gone, identity: 'gone' }))
    const again = await inProcess(wt, 'editor start', { timeout: 20 }, f.env())
    expect(again.error).toBeNull()
    // The dead editor's reservation is dropped: the set is this worktree's now, or, when something
    // else on the machine listens on it, nobody's.
    const after = reservationRoot(other)
    expect([null, wt]).toContain(after)
    expect(startedEditor.parse(again.data).started.ports.debug === first).toBe(after !== null)
  },
  60_000,
)

withProcfs(
  "the language server port is read from the checkout's open editor's --lsp-port",
  async () => {
    const { root } = editorProject(onClose)
    expect(editorLspPort(root)).toBeNull()
    const editor = spawn(
      'sh',
      ['-c', 'sleep 30; true', 'godot', '--editor', '--path', root, '--lsp-port', '6123'],
      { argv0: 'godot', stdio: 'ignore' },
    )
    cleanup.push(() => {
      editor.kill('SIGKILL')
    })
    await poll(() => editorLspPort(root) !== null)
    expect(editorLspPort(root)).toBe(6123)
  },
)
