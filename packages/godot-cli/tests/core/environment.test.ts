// The runtime and shell an operation runs in: Bun's version, the dev shell's Nix, a private network
// and the checkout's emptied worktrees.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, expect, it, vi } from 'vitest'

import { workspace } from '../../src/core/context.ts'
import { devEnvironment } from '../../src/core/dev-shell.ts'
import { emptyWorktrees } from '../../src/core/disk.ts'
import { assertBun, privateCommand, versionAtLeast } from '../../src/core/environment.ts'
import { fixture } from '../support/fixtures.ts'
import { onPlatform } from '../support/platform.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  vi.unstubAllEnvs()
  for (const close of cleanup.splice(0).toReversed()) close()
})

it('compares versions part by part, a missing part counting as 0', () => {
  expect(versionAtLeast('v1.4', '1.4.0')).toBe(true)
  expect(versionAtLeast('1.4.1', '1.4')).toBe(true)
  expect(versionAtLeast('1.3.9', '1.4.0')).toBe(false)
  expect(versionAtLeast('7.0.2', '7.0.0')).toBe(true)
  expect(versionAtLeast('6.1.0', '7.0.0')).toBe(false)
})

it('refuses a Bun older than 1.4', () => {
  expect(() => {
    assertBun('1.3.9')
  }).toThrow(expect.objectContaining({ code: 'RUNTIME_TOO_OLD' }))
  expect(() => {
    assertBun('1.4.0')
  }).not.toThrow()
})

it('a profile that asks for Nix fails when nix is not on PATH, or there is no PATH', async () => {
  const f = fixture({ 'godot-cli.json': JSON.stringify({ version: 1, devShell: 'nix' }) })
  cleanup.push(f.close)
  vi.stubEnv('GODOT_CLI_SHELL', '')
  vi.stubEnv('PATH', '/no-such-folder')
  await expect(devEnvironment(f.ws)).rejects.toMatchObject({ code: 'DEVSHELL_UNAVAILABLE' })
  vi.stubEnv('PATH', undefined)
  await expect(devEnvironment(f.ws)).rejects.toMatchObject({ code: 'DEVSHELL_UNAVAILABLE' })
})

it('a project outside git has no worktrees', () => {
  const folder = mkdtempSync(join(tmpdir(), 'godot-cli-no-git-'))
  cleanup.push(() => {
    rmSync(folder, { recursive: true, force: true })
  })
  writeFileSync(join(folder, 'project.godot'), 'config_version=5\n')
  const ws = workspace(folder)
  expect(ws.gitRoot).toBeNull()
  expect(emptyWorktrees(ws)).toEqual([])
})

it('a private network is refused off Linux', async () => {
  await expect(onPlatform('darwin', () => privateCommand(['godot']))).rejects.toMatchObject({
    code: 'ISOLATION_UNAVAILABLE',
  })
})
