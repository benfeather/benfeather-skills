import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { gdbCommand } from '../../src/game-tests/stacks.ts'

const cleanup: string[] = []
afterEach(() => {
  for (const path of cleanup.splice(0)) rmSync(path, { recursive: true, force: true })
})

/** A folder holding empty executables of the given names, to put on PATH. */
function bin(...names: readonly string[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'stacks-bin-'))
  cleanup.push(dir)
  for (const name of names) {
    writeFileSync(join(dir, name), '#!/bin/sh\n')
    chmodSync(join(dir, name), 0o755)
  }
  return dir
}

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
})
