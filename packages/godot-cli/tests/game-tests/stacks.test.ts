import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { captureStacks, gdbCommand } from '../../src/game-tests/stacks.ts'
import { onPlatform } from '../support/platform.ts'

const cleanup: string[] = []
afterEach(() => {
  for (const path of cleanup.splice(0)) rmSync(path, { recursive: true, force: true })
})

/**
 * A folder holding executables of the given names, to put on PATH.
 *
 * @param names - The executables' names.
 * @param script - What each runs, after its #! line.
 * @returns The folder.
 */
function binWith(names: readonly string[], script: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'stacks-bin-'))
  cleanup.push(dir)
  for (const name of names) {
    writeFileSync(join(dir, name), script)
    chmodSync(join(dir, name), 0o755)
  }
  return dir
}

/**
 * A folder holding empty executables of the given names, to put on PATH.
 *
 * @param names - The executables' names.
 * @returns The folder.
 */
const bin = (...names: readonly string[]): string => binWith(names, '#!/bin/sh\n')

function flake(withNix: boolean): string {
  const dir = mkdtempSync(join(tmpdir(), 'stacks-flake-'))
  cleanup.push(dir)
  mkdirSync(join(dir, 'nix'))
  writeFileSync(join(dir, 'project.godot'), '')
  if (withNix) writeFileSync(join(dir, 'nix/flake.nix'), '{}\n')
  return dir
}

it('gdb comes from PATH first, then from the flake through nix, else none', () => {
  const gdb = bin('gdb', 'nix')
  expect(gdbCommand({ PATH: gdb })).toEqual([join(gdb, 'gdb')])
  const nix = bin('nix')
  const dev = flake(true)
  expect(gdbCommand({ PATH: nix }, dev)).toEqual([
    join(nix, 'nix'),
    'develop',
    `path:${join(dev, 'nix')}`,
    '--command',
    'gdb',
  ])
  expect(gdbCommand({ PATH: bin() }, dev)).toBeNull()
  expect(gdbCommand({ PATH: nix }, flake(false))).toBeNull()
  expect(gdbCommand({ PATH: nix }, '')).toBeNull()
  expect(gdbCommand({ PATH: nix })).toBeNull()
  expect(gdbCommand({})).toBeNull()
})

/**
 * A proc file system holding the files given, each path under it.
 *
 * @param files - Each file's path and text.
 * @param links - Each symlink's path and target.
 * @returns The folder.
 */
function proc(
  files: Readonly<Record<string, string>>,
  links: Readonly<Record<string, string>> = {},
): string {
  const dir = mkdtempSync(join(tmpdir(), 'stacks-proc-'))
  cleanup.push(dir)
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
  for (const [path, target] of Object.entries(links)) {
    mkdirSync(join(dir, path, '..'), { recursive: true })
    symlinkSync(target, join(dir, path))
  }
  return dir
}

// Group 100: its leader (pid 100, two threads, one gone from under it), a shell (102) whose command
// line is gone and one (104) whose executable is too; 103 is in a group of its own.
const hung = () =>
  proc(
    {
      '100/stat': '100 (godot (main)) S 1 100 100 0',
      '100/cmdline': 'godot\0--headless\0',
      '100/task/100/stat': '100 (godot) S 1 100 100 0',
      '100/task/100/comm': 'godot\n',
      '100/task/100/wchan': 'futex_wait_queue\n',
      '100/task/101/comm': 'worker\n',
      '102/stat': '102 (sh) S 100 100 100 0',
      '103/stat': '103 (other) S 1 103 103 0',
      '104/stat': '104 (gone) Z 100 100 100 0',
      'self/stat': 'not a process',
    },
    { '102/exe': '/usr/bin/sh' },
  )

/**
 * captureStacks as on Linux, whose /proc each test stands in for.
 * @param pgid - The hung process group.
 * @param sources - Where its processes are read from.
 * @returns The group's stacks, as text.
 */
const stacksOn: typeof captureStacks = (pgid, sources) =>
  onPlatform('linux', () => captureStacks(pgid, sources))

it("describes each process of a hung group from /proc, leader first, with gdb's stacks", async () => {
  const gdb = binWith(
    ['gdb'],
    '#!/bin/sh\necho "[New LWP 7]"\necho "warning: Could not load shared library"\necho "#0 main () at $4"\n',
  )
  const stacks = await stacksOn(100, { env: { PATH: gdb }, root: '', proc: hung() })
  const lines = stacks.split('\n')
  expect(lines).toContain('--- process 100: godot --headless')
  expect(lines).toContain('  100 godot state=S wchan=futex_wait_queue')
  expect(lines).toContain('  101 worker state=? wchan=-')
  expect(lines).toContain('--- process 102: /usr/bin/sh')
  expect(lines).toContain('--- process 104: ?')
  expect(lines).toContain('#0 main () at 100')
  expect(stacks).not.toContain('process 103')
  expect(stacks).not.toContain('LWP')
  expect(stacks).not.toContain('warning')
  expect(stacks.indexOf('process 100')).toBeLessThan(stacks.indexOf('process 102'))
})

it('says when there is no gdb, when it ran out of time, and when it would not start', async () => {
  const none = await stacksOn(100, { env: { PATH: bin() }, root: '', proc: hung() })
  expect(none).toContain('(no gdb on PATH')
  const slow = binWith(['gdb'], `#!/bin/sh\n${Bun.which('sleep')} 5\n`)
  const timed = { env: { PATH: slow }, root: '', proc: hung(), gdbLimitMs: 50 }
  expect(await stacksOn(100, timed)).toContain('(gdb timed out after 0.05 s)')
  const broken = binWith(['gdb'], '#!/nonexistent/sh\n')
  expect(await stacksOn(100, { env: { PATH: broken }, root: '' })).toContain('(gdb failed: ')
})

it('reads a group it cannot list as its leader alone, gone', async () => {
  const missing = join(tmpdir(), 'stacks-no-proc')
  const stacks = await stacksOn(100, { env: { PATH: bin() }, root: '', proc: missing })
  expect(stacks).toContain('--- process 100: ?\nThreads:\n  (gone)')
})

it('takes stacks on Linux only', async () => {
  const stacks = await onPlatform('darwin', () => captureStacks(1, { env: {}, root: '' }))
  expect(stacks).toBe('(stacks are taken on Linux only, not darwin)')
})
