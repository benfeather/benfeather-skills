import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it, vi } from 'vitest'

import { gib, memoryVerdict, type ProcessMemory } from '../src/index.ts'
import { runMeasurer, runMemory, watchMemory } from '../src/memory-watch.ts'
import { checkout } from './fixtures.ts'
import { onPlatform } from './platform.ts'

/**
 * A process folder as Linux's /proc keeps one: each process's stat, status and cmdline.
 * @param root - The folder to make it in.
 * @returns The proc folder.
 */
function procFolder(root: string): string {
  const proc = join(root, 'proc')
  const add = (pid: number, files: Readonly<Record<string, string>>) => {
    mkdirSync(join(proc, String(pid)), { recursive: true })
    for (const [name, text] of Object.entries(files))
      writeFileSync(join(proc, String(pid), name), text)
  }
  // The leader, whose command name holds a space and parentheses.
  add(100, {
    stat: '100 (godot (x) y) S 1 100 100 0',
    status: 'Name:\tgodot\nVmRSS:\t    2048 kB\n',
    cmdline: 'godot\0--log-file\0/logs/host.log\0',
  })
  // A copy leading a group of its own, before its memory is mapped.
  add(101, { stat: '101 (sh) S 100 101 101 0', status: 'Name:\tsh\n', cmdline: 'sh\0' })
  // One in the leader's group under that copy, which exited between its stat and its status, and
  // one that exited before its stat.
  add(102, { stat: '102 (sleep) S 101 100 100 0' })
  add(103, {})
  add(200, { stat: '200 (other) S 1 200 200 0', status: 'VmRSS:\t1 kB\n', cmdline: 'other\0' })
  mkdirSync(join(proc, 'self'))
  return proc
}

it("measures a run's group and descendants on Linux from its process folder", async () => {
  const { ws, close } = checkout()
  const members = await onPlatform('linux', () => runMemory(100, procFolder(ws.root)))
  close()
  expect(members.toSorted((a, b) => a.pid - b.pid)).toEqual([
    {
      pid: 100,
      ppid: 1,
      pgid: 100,
      rssBytes: 2048 * 1024,
      command: ['godot', '--log-file', '/logs/host.log'],
    },
    { pid: 101, ppid: 100, pgid: 101, rssBytes: 0, command: ['sh'] },
  ])
})

it('counts a process the run starts on Linux from the next look, at every fourth measure', async () => {
  const { ws, close } = checkout()
  const proc = procFolder(ws.root)
  const counts = await onPlatform('linux', () => {
    const measure = runMeasurer(100, proc)
    const before = measure().length
    mkdirSync(join(proc, '104'))
    writeFileSync(join(proc, '104', 'stat'), '104 (godot) S 100 100 100 0')
    writeFileSync(join(proc, '104', 'status'), 'VmRSS:\t1 kB\n')
    writeFileSync(join(proc, '104', 'cmdline'), 'godot\0')
    return [before, ...Array.from({ length: 4 }, () => measure().length)]
  })
  close()
  expect(counts).toEqual([2, 2, 2, 2, 3])
})

it('measures a run from ps elsewhere, and on a Linux with no process folder', async () => {
  const elsewhere = await onPlatform('darwin', () => runMemory(process.pid))
  const bare = await onPlatform('linux', () => runMemory(process.pid, '/nonexistent'))
  for (const members of [elsewhere, bare])
    expect(members.map((entry) => entry.pid)).toContain(process.pid)
})

const limit = {
  setting: 'engine.memoryGB',
  owner: 'test',
  processBytes: 4 * gib,
  totalBytes: 6 * gib,
  claimBytes: 6 * gib,
}
const held = (pid: number, gb: number, command: readonly string[]): ProcessMemory => ({
  pid,
  pgid: pid,
  rssBytes: gb * gib,
  command,
})

it("names the process that held most, by its program and log, and the run's total past its limit", () => {
  const error = memoryVerdict(
    [held(1, 3.5, ['/bin/godot', '--log-file', '/logs/client.log']), held(2, 3, ['godot'])],
    limit,
  )
  expect(error?.message).toMatch(/godot \(pid \d, client\.log\).*2 processes held 6\.5/u)
  expect(memoryVerdict([], limit)).toBeUndefined()
  expect(memoryVerdict([held(3, 5, [])], limit)?.message).toMatch(/\? \(pid 3\)/u)
})

it("keeps a run's peak, measuring it every tick until stopped", async () => {
  vi.useFakeTimers()
  const watch = watchMemory(
    process.pid,
    { ...limit, processBytes: 64 * gib, totalBytes: 64 * gib },
    () => undefined,
  )
  await vi.advanceTimersByTimeAsync(300)
  watch.stop()
  vi.useRealTimers()
  expect(watch.peakBytes()).toBeGreaterThan(0)
  expect(watch.error()).toBeUndefined()
})
