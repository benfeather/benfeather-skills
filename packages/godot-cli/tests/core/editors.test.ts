// Finding a checkout's open editors: from the machine's processes, or from the toolkit's registry
// where those can't be read.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import type { ProcessEntry } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it, vi } from 'vitest'

import { checkoutEditors, displayOf, editorPids } from '../../src/core/editors.ts'
import { processTable } from '../../src/core/process-table.ts'
import { fixture, freshLoad, until, scratch } from '../support/fixtures.ts'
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
 * The editors module over a process table of the test's own, or none (null).
 *
 * @param table - The processes.
 * @returns The module.
 */
async function editorsOf(table: readonly ProcessEntry[] | null) {
  vi.doMock('../../src/core/process-table.ts', () => ({ processTable: () => table }))
  const editors = await freshLoad(() => import('../../src/core/editors.ts'))
  vi.doUnmock('../../src/core/process-table.ts')
  return editors
}

/**
 * A pid no process has: a process that has ended.
 *
 * @returns The pid.
 */
const ended = (): number => Bun.spawnSync(['true']).pid

it('finds an editor started in the checkout with no project named, by its folder', async () => {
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
  await until(() => checkoutEditors(ws.root).length > 0)
  expect(checkoutEditors(ws.root)).toEqual([editor.pid])
  expect(editorPids(ws)).toEqual([editor.pid])
})

it('leaves out a child the editor has forked, which has its command line until it execs', async () => {
  const ws = checkout()
  // The child is a subshell, which never execs. Both wait on the pipe the test holds: the child on
  // a copy of it, since sh gives a background job no input of its own.
  const script = 'exec 3<&0; (read -r _ <&3) & echo "$!"; read -r _'
  const editor = spawn('sh', ['-c', script, 'godot', '--editor'], {
    argv0: 'godot',
    cwd: ws.root,
    env: {},
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  cleanup.push(() => {
    editor.kill('SIGKILL')
    // Ends the child, which the kill leaves running.
    editor.stdin.end()
  })
  const child = Number(String(await once(editor.stdout, 'data')))
  const lineOf = (wanted: number | undefined) =>
    processTable()?.find(({ pid }) => pid === wanted)?.command
  expect(lineOf(child)).toEqual(lineOf(editor.pid))
  expect(checkoutEditors(ws.root)).toEqual([editor.pid])
})

it("lists an editor's child that has a command line of its own, as one restarting may", async () => {
  const ws = checkout()
  const command = ['godot', '--editor', '--path', ws.root]
  const process = (pid: number, parent: number, ...more: string[]) => ({
    pid,
    command: [...command, ...more],
    folder: () => ws.root,
    parent: () => parent,
  })
  // 3 is a fork of 1, and 4 a fork of that fork.
  const { checkoutEditors: listed } = await editorsOf([
    process(1, 0),
    process(2, 1, '--verbose'),
    process(3, 1),
    process(4, 3),
  ])
  expect(listed(ws.root)).toEqual([1, 2])
})

it('on macOS a headless editor counts as open, but an import that quits does not', async () => {
  const ws = checkout()
  const command = ['godot', '--headless', '--editor', '--path', ws.root]
  const folder = () => ws.root
  const gone = () => {
    throw new Error('ended')
  }
  const parent = () => 0
  const { checkoutEditors: listed } = await editorsOf([
    { pid: 1, command, folder, parent },
    { pid: 2, command: [...command, '--quit'], folder, parent },
    { pid: 3, command, folder: gone, parent },
    { pid: 4, command: ['godot', '--path', ws.root], folder, parent },
    { pid: 5, command: [], folder, parent },
  ])
  expect(await onPlatform('darwin', () => listed(ws.root, true))).toEqual([1])
  expect(await onPlatform('linux', () => listed(ws.root, true))).toEqual([])
  expect(await onPlatform('linux', () => listed(ws.root))).toEqual([1, 2])
})

it('reads each process of a /proc, but one that ended as it was read', async () => {
  const proc = mkdtempSync(join(scratch, 'proc-'))
  cleanup.push(() => {
    rmSync(proc, { recursive: true, force: true })
  })
  for (const name of ['7', '8', 'self']) mkdirSync(join(proc, name))
  writeFileSync(join(proc, '7/cmdline'), 'godot\0--editor\0')
  writeFileSync(join(proc, '7/stat'), '7 (godot) (x) y) S 42 7 7 0 -1\n')
  symlinkSync(proc, join(proc, '7/cwd'))
  const table = await onPlatform('linux', () => processTable(proc))
  expect(table?.map(({ pid, command }) => ({ pid, command }))).toEqual([
    { pid: 7, command: ['godot', '--editor'] },
  ])
  expect(table?.[0]?.folder()).toBe(realpathSync(proc))
  expect(table?.[0]?.parent()).toBe(42)
})

it('finds no editor for a checkout that is gone', () => {
  expect(checkoutEditors(join(scratch, 'no-such-checkout'))).toEqual([])
})

it("where processes can't be read, a checkout's editors are the registry's live entries for it", async () => {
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
  const blind = await editorsOf(null)
  expect(await onPlatform('darwin', () => blind.editorPids(ws))).toEqual([process.pid])
  expect(blind.checkoutEditors(ws.root)).toEqual([])
  expect(blind.editorLspPort(ws.root)).toBeNull()
})

it('gives the display variables a process started with, and no other', () => {
  const proc = mkdtempSync(join(scratch, 'proc-'))
  cleanup.push(() => {
    rmSync(proc, { recursive: true, force: true })
  })
  mkdirSync(join(proc, '7'))
  writeFileSync(join(proc, '7/environ'), 'DISPLAY=:1\0HOME=/home/me\0XAUTHORITY=/a=b\0')
  expect(displayOf(7, proc)).toEqual({ DISPLAY: ':1', XAUTHORITY: '/a=b' })
})

it('a process that has ended gives no display', () => {
  expect(displayOf(ended())).toEqual({})
})
