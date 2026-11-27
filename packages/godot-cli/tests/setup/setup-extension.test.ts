// setup installs godot-dev's toolkit extension where the project has the toolkit add-on, and says
// to commit it until git tracks it; doctor's health names the fix for a missing copy.
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { git } from 'dev-runtime'
import { expect, it } from 'vitest'

import { extensionPath } from '../../src/mcp-extension/mcp-extension.ts'
import { extensionHealth } from '../../src/setup/extension-health.ts'
import { setupExtension } from '../../src/setup/setup-extension.ts'
import { useFixtures } from '../support/fixtures.ts'

const make = useFixtures()
const toolkit = { 'addons/godot_mcp_toolkit/plugin.cfg': '[plugin]\n' }

it('installs the extension and says to commit it until git tracks it', async () => {
  const { ws } = make(toolkit)
  const done = await setupExtension(ws)
  expect(done.installed).toContain(extensionPath)
  expect(done.health).toMatchObject({ needed: true, standing: 'current', tracked: false })
  expect(done.health).toHaveProperty(
    'next',
    expect.stringMatching(/^Commit addons\/godot_dev_mcp/u),
  )
  git(ws.root, ['add', '-A'])
  git(ws.root, ['commit', '-qm', 'extension'])
  expect(extensionHealth(ws)).toEqual({ needed: true, standing: 'current', tracked: true })
  expect((await setupExtension(ws)).installed).toEqual([])
})

it('installs nothing in a project without the toolkit add-on', async () => {
  const { ws } = make({ 'project.godot': '' })
  const done = await setupExtension(ws)
  expect(done).toMatchObject({ installed: [], health: { needed: false } })
  expect(existsSync(join(ws.root, dirname(extensionPath)))).toBe(false)
})

it("names the extension-only install as the fix for a checkout that lacks the extension the toolkit's project needs", () => {
  const { ws } = make(toolkit)
  expect(extensionHealth(ws)).toMatchObject({
    standing: 'absent',
    next: /`godot-dev mcp addon --extension-only`/u,
  })
})
