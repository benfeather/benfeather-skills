// The macOS process table: what libSystem gives of each process, read into its command and folder.
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'

import { waitLimitMs } from '@benfeather-skills/vitest-setup/waits'
import { freshLoad } from '@benfeather-skills/vitest-setup/fresh-load'
import { expect, it, vi } from 'vitest'

import { alive } from '../src/process-identity.ts'
import { libSystem, macProcesses, macZombie, type LibSystem } from '../src/mac-processes.ts'
import { onPlatform } from './platform.ts'

/**
 * What KERN_PROCARGS2 gives for a process: its argument count, program, arguments and environment.
 * @param command - The arguments.
 * @returns The bytes.
 */
function processArguments(command: readonly string[]): Uint8Array {
  const text = `/Applications/Godot.app/Contents/MacOS/Godot\0\0\0\0${command.join('\0')}\0HOME=/Users/me\0`
  const bytes = new Uint8Array(4 + Buffer.byteLength(text))
  new DataView(bytes.buffer).setInt32(0, command.length, true)
  bytes.set(new TextEncoder().encode(text), 4)
  return bytes
}

/** A libSystem that knows one readable process, 41, and another user's, 42. */
const library: LibSystem = {
  proc_listallpids: (out) => {
    if (out instanceof Int32Array) out.set([41, 42])
    return 2
  },
  sysctl: (...[name, , out, size]) => {
    if (!(name instanceof Int32Array) || name[2] !== 41) return -1
    const bytes = processArguments(['Godot', '--editor', '--path', '/Users/me/My Game'])
    if (out instanceof Uint8Array) out.set(bytes)
    if (size instanceof BigUint64Array) size[0] = BigInt(bytes.byteLength)
    return 0
  },
  proc_pidinfo: (...[pid, flavor, , out]) => {
    if (!(out instanceof Uint8Array)) return 0
    // PROC_PIDTBSDINFO's status, SZOMB for 42, else SRUN, and its parent, 7
    if (flavor === 3) {
      out[4] = pid === 42 ? 5 : 2
      new DataView(out.buffer).setUint32(16, 7, true)
    } else out.set(new TextEncoder().encode('/Users/me'), 152)
    return out.byteLength
  },
}

it("gives each readable process's arguments, spaces and all, its folder and its parent", () => {
  const processes = macProcesses(library)
  expect(processes?.map(({ pid, command }) => ({ pid, command }))).toEqual([
    { pid: 41, command: ['Godot', '--editor', '--path', '/Users/me/My Game'] },
  ])
  expect(processes?.[0]?.folder()).toBe('/Users/me')
  expect(processes?.[0]?.parent()).toBe(7)
})

it('tells a process that has ended, its parent yet to ask, from a running one', () => {
  expect(macZombie(41, library)).toBe(false)
  expect(macZombie(42, library)).toBe(true)
})

it('without libSystem no process can be read, which is not the same as none', () => {
  expect(libSystem('/nonexistent/libSystem.dylib')).toBeNull()
  expect(macProcesses(null)).toBeNull()
  expect(macZombie(42, null)).toBe(false)
})

it('off a Mac, which alone has libSystem there, no process can be read', () => {
  expect(macProcesses() === null).toBe(process.platform !== 'darwin')
  expect(macZombie(process.pid)).toBe(false)
})

it('a process that has ended does not run, though its parent has yet to ask on macOS', async () => {
  const { alive: runs } = await freshLoad(() => {
    vi.doMock('../src/mac-processes.ts', () => ({
      macZombie: (pid: number) => pid === process.pid,
    }))
    return import('../src/process-identity.ts')
  })
  vi.doUnmock('../src/mac-processes.ts')
  expect(await onPlatform('darwin', () => runs(process.pid))).toBe(false)
  expect(await onPlatform('darwin', () => runs(process.ppid))).toBe(true)
})

it.skipIf(process.platform !== 'darwin')("reads this Mac's own processes", async () => {
  const child = spawn('sleep', ['30', '0'], { cwd: tmpdir(), stdio: 'ignore' })
  const own = () => macProcesses()?.find(({ pid }) => pid === child.pid)
  // Until the child execs, its command line is still this process's own
  // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
  while (own()?.command[0] !== 'sleep') await Bun.sleep(1)
  expect(own()?.command).toEqual(['sleep', '30', '0'])
  expect(own()?.folder()).toBe(tmpdir())
  expect(own()?.parent()).toBe(process.pid)
  child.kill('SIGKILL')
  // Nothing here lets the event loop run, so the child stays a zombie: this process never reaps it
  const ended = Date.now() + waitLimitMs
  while (alive(child.pid ?? 0) && Date.now() < ended) Bun.sleepSync(5)
  expect(alive(child.pid ?? 0)).toBe(false)
})
