// How doctor and setup read a checkout's copy of the toolkit extension: edited, newer, partly
// installed, or outside git.
import { appendFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { extensionRecovery } from '../../src/mcp-extension/install-mcp-extension.ts'
import { extensionPath } from '../../src/mcp-extension/mcp-extension.ts'
import { extensionHealth } from '../../src/setup/extension-health.ts'
import { setupExtension } from '../../src/setup/setup-extension.ts'
import { helperPaths, shipped, stamp } from '../support/extension-project.ts'
import { useFixtures } from '../support/fixtures.ts'

const make = useFixtures()
const toolkit = { 'addons/godot_mcp_toolkit/plugin.cfg': '[plugin]\n' }

/**
 * A checkout with the toolkit add-on and the extension as setup installs it.
 *
 * @returns The fixture.
 */
async function installed() {
  const f = make(toolkit)
  await setupExtension(f.ws)
  return f
}

it('an edited copy is kept by setup, which says so, and doctor names the recovery', async () => {
  const f = await installed()
  appendFileSync(join(f.ws.root, extensionPath), '# mine\n')
  const kept = await setupExtension(f.ws)
  expect(kept.notes?.length).toBeGreaterThan(0)
  expect(kept.health).toMatchObject({
    standing: 'edited',
    next: expect.stringContaining(extensionRecovery) as unknown,
  })
})

it('a copy from a newer godot-cli stands as newer, with no install step', async () => {
  const f = await installed()
  f.write(extensionPath, stamp(shipped.replace(/^const VERSION := \d+$/mu, 'const VERSION := 999')))
  const health = extensionHealth(f.ws)
  expect(health).toMatchObject({ standing: 'newer' })
  expect(JSON.stringify(health)).not.toContain('--extension-only')
})

it('a bundle missing some of its scripts stands as older, and outside git as ignored', async () => {
  const f = await installed()
  rmSync(join(f.ws.root, String(helperPaths[0])))
  expect(extensionHealth({ ...f.ws, gitRoot: null })).toMatchObject({
    standing: 'older',
    ignored: true,
  })
})
