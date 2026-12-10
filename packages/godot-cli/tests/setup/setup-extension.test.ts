// setup installs godot-cli's toolkit extension where the project has the toolkit add-on, and says
// to gitignore it until git does, as setup writes it in each checkout; doctor's health names the
// fix for a missing, unignored or tracked copy.
import { existsSync, mkdirSync, renameSync, symlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { git } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import { extensionPath } from '../../src/mcp-extension/mcp-extension.ts'
import { extensionHealth } from '../../src/setup/extension-health.ts'
import { setupExtension } from '../../src/setup/setup-extension.ts'
import { useFixtures } from '../support/fixtures.ts'

const make = useFixtures()
const toolkit = { 'addons/godot_mcp_toolkit/plugin.cfg': '[plugin]\n' }
const folder = dirname(extensionPath)
const ignoreLine = '.tmp/\n/addons/godot_cli_mcp\n'

it('installs the extension and says to gitignore it until git does', async () => {
  const { ws, write } = make(toolkit)
  const done = await setupExtension(ws)
  expect(done.installed).toContain(extensionPath)
  expect(done.health).toMatchObject({ needed: true, standing: 'current', ignored: false })
  expect(done.health).toHaveProperty(
    'next',
    expect.stringMatching(/^Add `\/addons\/godot_cli_mcp` to \.gitignore/u),
  )
  write('.gitignore', ignoreLine)
  expect(extensionHealth(ws)).toEqual({ needed: true, standing: 'current', ignored: true })
  expect((await setupExtension(ws)).installed).toEqual([])
})

it('takes the folder line with a trailing slash too', async () => {
  const { ws, write } = make(toolkit)
  await setupExtension(ws)
  write('.gitignore', `/${folder}/\n`)
  expect(extensionHealth(ws)).toEqual({ needed: true, standing: 'current', ignored: true })
})

it('says to untrack a committed copy, and to ignore it while .gitignore lacks the line', async () => {
  const { ws, write } = make(toolkit)
  await setupExtension(ws)
  git(ws.root, ['add', '-A'])
  git(ws.root, ['commit', '-qm', 'extension'])
  expect(extensionHealth(ws)).toMatchObject({
    ignored: false,
    next: /^Untrack addons\/godot_cli_mcp\/ \(`git rm -r --cached addons\/godot_cli_mcp`\) and add `\/addons\/godot_cli_mcp` to \.gitignore/u,
  })
  write('.gitignore', ignoreLine)
  expect(extensionHealth(ws)).toMatchObject({ ignored: false, next: /^Untrack [^:]+: setup/u })
  git(ws.root, ['rm', '-rq', '--cached', folder])
  expect(extensionHealth(ws)).toEqual({ needed: true, standing: 'current', ignored: true })
})

it('reads a symlinked folder as ignored by the line without its trailing slash', async () => {
  const { ws, write } = make(toolkit)
  const { root } = ws
  await setupExtension(ws)
  mkdirSync(join(root, 'shared'))
  renameSync(join(root, folder), join(root, 'shared/godot_cli_mcp'))
  symlinkSync('../shared/godot_cli_mcp', join(root, folder))
  write('.gitignore', `.tmp/\nshared/\n/${folder}/\n`)
  expect(extensionHealth(ws)).toMatchObject({ standing: 'current', ignored: false })
  write('.gitignore', `.tmp/\nshared/\n/${folder}\n`)
  expect(extensionHealth(ws)).toEqual({ needed: true, standing: 'current', ignored: true })
})

it('installs nothing in a project without the toolkit add-on', async () => {
  const { ws } = make({ 'project.godot': '' })
  const done = await setupExtension(ws)
  expect(done).toMatchObject({ installed: [], health: { needed: false } })
  expect(existsSync(join(ws.root, folder))).toBe(false)
})

it("names the extension-only install as the fix for a checkout that lacks the extension the toolkit's project needs", () => {
  const { ws, write } = make(toolkit)
  expect(extensionHealth(ws)).toMatchObject({
    standing: 'absent',
    next: /`godot-cli mcp addon --extension-only`.+ Add `\/addons\/godot_cli_mcp` to \.gitignore/u,
  })
  write('.gitignore', ignoreLine)
  expect(extensionHealth(ws)).toMatchObject({
    standing: 'absent',
    ignored: true,
    next: /^Run `godot-cli mcp addon --extension-only`[^.]+\.$/u,
  })
})
