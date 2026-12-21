// Finding a checkout's open editors: from /proc on Linux, from the toolkit's registry elsewhere.
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it, vi } from 'vitest'

import { checkoutEditors, displayOf, editorPids } from '../../src/core/editors.ts'
import { fixture, poll, scratch, withProcfs } from '../support/fixtures.ts'
import { onPlatform } from '../support/platform.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  vi.unstubAllEnvs()
  for (const close of cleanup.splice(0).toReversed()) close()
})

/**
 * A checkout with a project, removed after the test.
 *
 * @returns Its workspace.
 */
function checkout() {
  const f = fixture({ 'project.godot': 'config_version=5\n' })
  cleanup.push(f.close)
  return f.ws
}

/**
 * A pid no process has: a process that has ended.
 *
 * @returns The pid.
 */
const ended = (): number => Bun.spawnSync(['true']).pid

withProcfs(
  'finds an editor started in the checkout with no project named, by its folder',
  async () => {
    const ws = checkout()
    // It never forks, since a child has its command line and folder until it execs: it waits on
    // a builtin read of the pipe the test holds, and has no $BASH_ENV to source.
    const editor = spawn('sh', ['-c', 'read -r _', 'godot', '--editor'], {
      argv0: 'godot',
      cwd: ws.root,
      env: {},
      stdio: ['pipe', 'ignore', 'ignore'],
    })
    cleanup.push(() => {
      editor.kill('SIGKILL')
    })
    await poll(() => checkoutEditors(ws.root).length > 0)
    expect(checkoutEditors(ws.root)).toEqual([editor.pid])
    expect(editorPids(ws)).toEqual([editor.pid])
    // Off Linux no /proc is read: only the registry names editors.
    expect(await onPlatform('darwin', () => checkoutEditors(ws.root))).toEqual([])
  },
)

it('finds no editor for a checkout that is gone', () => {
  expect(checkoutEditors(join(scratch, 'no-such-checkout'))).toEqual([])
})

it("off Linux, a checkout's editors are the registry's live entries for it", async () => {
  const ws = checkout()
  const home = mkdtempSync(join(scratch, 'home-'))
  cleanup.push(() => {
    rmSync(home, { recursive: true, force: true })
  })
  vi.stubEnv('HOME', home)
  const entries = join(home, 'Library/Application Support/godot-mcp-toolkit/entries')
  mkdirSync(entries, { recursive: true })
  const entry = (name: string, fields: object) => {
    // The toolkit lowercases a checkout's path on macOS.
    writeFileSync(join(entries, name), JSON.stringify({ _key: ws.root.toLowerCase(), ...fields }))
  }
  entry('live.json', { pid: process.pid, port: 6010 })
  entry('ended.json', { pid: ended(), port: 6011 })
  entry('unbound.json', { pid: process.pid, port: 0 })
  entry('other.json', { _key: join(ws.root, 'other').toLowerCase(), pid: process.pid, port: 6012 })
  writeFileSync(join(entries, 'torn.json'), '{')
  expect(await onPlatform('darwin', () => editorPids(ws))).toEqual([process.pid])
})

it('a process that has ended gives no display', () => {
  expect(displayOf(ended())).toEqual({})
})
