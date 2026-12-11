import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { ownEnv } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import { subclasses } from '../../src/checks/type-check.ts'
import { Job } from '../../src/core/jobs.ts'
import { isolatedSettings, engineProject } from '../../src/engine/godot.ts'
import { loadOperations } from '../../src/registry.ts'
import { useFixtures } from '../support/fixtures.ts'

await loadOperations()

const setup = useFixtures()

it('private settings remove plugin/runtime entries without changing source settings', () => {
  const text =
    '[autoload]\nMCPRuntimeServer="*res://runtime.gd"\nOther="*res://other.gd"\n\n[editor_plugins]\nenabled=PackedStringArray("res://plugin.cfg")\n\n[rendering]\nsetting=1\n'
  const isolated = isolatedSettings(text)
  expect(isolated).not.toContain('MCPRuntimeServer=')
  expect(isolated).not.toContain('plugin.cfg')
  expect(isolated).toContain('Other=')
  expect(isolated).toContain('[rendering]')
  const f = setup({ 'project.godot': text }),
    job = new Job(f.ws, 'import', {})
  const path = engineProject({
    ws: f.ws,
    job,
    signal: new AbortController().signal,
    env: ownEnv(),
  })
  expect(readFileSync(join(f.ws.root, 'project.godot'), 'utf8')).toBe(text)
  expect(readFileSync(join(path, 'project.godot'), 'utf8')).toBe(isolated)
  expect(existsSync(join(f.ws.root, 'override.cfg'))).toBe(false)
})
it("a job's engine project keeps settings and cache private, but source saves reach the checkout", () => {
  const f = setup({
    'project.godot': '[application]\n',
    '.godot/cache.cfg': 'cache\n',
    'root.tres': 'old\n',
    'data/item.tres': 'old\n',
  })
  const project = engineProject({
    ws: f.ws,
    job: new Job(f.ws, 'test', {}),
    signal: new AbortController().signal,
    env: ownEnv(),
  })
  // As Godot saves headless: in place, through the project's links to the checkout.
  for (const path of [
    'project.godot',
    '.godot/cache.cfg',
    'root.tres',
    'root_new.tres',
    'data/item.tres',
    'data/new.tres',
  ])
    writeFileSync(join(project, path), 'saved\n')
  expect(f.changes()).toEqual([' M data/item.tres', ' M root.tres', '?? data/new.tres'])
})
it('subclass checking follows named and path-based inheritance', () => {
  const f = setup({
    'base.gd': 'class_name Base\nextends Node\n',
    'child.gd': 'class_name Child\nextends Base\n',
    'grandchild.gd': 'extends "res://child.gd"\n',
    'other.gd': 'extends Node\n',
  })
  expect(
    subclasses({ ws: f.ws, env: ownEnv(), signal: new AbortController().signal }, ['base.gd']),
  ).toEqual(['base.gd', 'child.gd', 'grandchild.gd'])
})
it('worktree editor calls are rejected without starting a server', async () => {
  // Simulate the durable workspace identity directly at the shared handler seam.
  const f = setup()
  const ctx = {
    ws: { ...f.ws, isWorktree: true },
    env: ownEnv(),
    signal: new AbortController().signal,
  }
  const { godotCall } = await import('../../src/mcp/mcp.ts')
  await expect(godotCall(ctx, [])).rejects.toThrow('main checkout')
})
it('catalog schemas can be produced without a live editor', async () => {
  const { godotCatalog } = await import('../../src/mcp/mcp.ts')
  const catalog = await godotCatalog()
  expect(catalog.tools.some((t) => t.name === 'script_write')).toBe(true)
  const refreshGroup = catalog.groups.find((g) => g.tools.includes('editor_refresh'))
  expect(refreshGroup).toBeDefined()
})

it('unit tests may deliberately exercise engine errors but cannot hide script errors or leaks', async () => {
  const { testErrors } = await import('../../src/engine/godot.ts')
  expect(testErrors.test('ERROR: ConfigFile parse error: Expected value')).toBe(false)
  expect(testErrors.test('SCRIPT ERROR: Invalid call')).toBe(true)
  expect(testErrors.test('ObjectDB instances leaked at exit')).toBe(true)
})
