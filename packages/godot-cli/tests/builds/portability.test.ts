import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { afterEach, expect, it, vi } from 'vitest'

import { mark } from '../../src/change/mark.ts'
import { config, projectConfigSchema } from '../../src/core/config.ts'
import { workspace } from '../../src/core/context.ts'
import { scratch } from '../support/fixtures.ts'
import { execute } from '../support/in-process.ts'

/**
 * Writes `value` to `path` as JSON, making its folder.
 * @param path - The path.
 * @param value - The value.
 */
function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify(value))
}

const directories: string[] = []
afterEach(() => {
  for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true })
})
function game() {
  mkdirSync(scratch, { recursive: true })
  const root = mkdtempSync(join(scratch, 'portable-'))
  directories.push(root)
  writeFileSync(join(root, 'project.godot'), 'config_version=5\n')
  return root
}
it('a game without Git, a package, Nix or a profile uses portable defaults', async () => {
  const root = game(),
    ws = workspace(root)
  expect(ws.gitRoot).toBeNull()
  expect(ws.isWorktree).toBe(false)
  expect(config(ws).format.gdscript).toEqual(['gdformat'])
  expect(config(ws).scenarios).toBeUndefined()
  expect(config(ws).extensions).toEqual([])
  expect((await execute('scenario list', {}, root)).data).toEqual({})
  expect((await execute('hooks install', {}, root)).data).toMatchObject({ installed: false })
  const before = mark(ws)
  writeFileSync(join(root, 'new.gd'), 'extends Node\n')
  expect(mark(ws)).not.toEqual(before)
})
it('profiles reject typos and expose the same schema used by config loading', () => {
  const root = game()
  writeJson(join(root, 'godot-cli.json'), { scenes: 'wrong-field' })
  expect(() => config(workspace(root), true)).toThrow('schema')
  writeJson(join(root, 'godot-cli.json'), { tests: { suffix: 4 } })
  expect(() => config(workspace(root))).toThrow('schema')
  expect(projectConfigSchema.safeParse({ version: 2 }).success).toBe(false)
})
it("a key this toolkit doesn't know is ignored with a warning, and fails a strict load", () => {
  const root = game()
  writeJson(join(root, 'godot-cli.json'), {
    tests: { suffix: '_spec.gd', laterKey: 1 },
    newer: true,
  })
  const warnings: string[] = []
  const spy = vi.spyOn(console, 'error').mockImplementation((line: string) => {
    warnings.push(line)
  })
  try {
    expect(config(workspace(root)).tests.suffix).toBe('_spec.gd')
    expect(config(workspace(root)).tests.suffix).toBe('_spec.gd')
  } finally {
    spy.mockRestore()
  }
  expect(warnings).toHaveLength(1)
  expect(warnings[0]).toContain('ignoring tests.laterKey, newer')
  expect(() => config(workspace(root), true)).toThrow('schema')
})
it("engine.slots, which moved to engine-runtime's machine config, is named there when a profile still sets it", () => {
  const root = game()
  writeJson(join(root, 'godot-cli.json'), { engine: { slots: 4 } })
  const warnings: string[] = []
  const spy = vi.spyOn(console, 'error').mockImplementation((line: string) => {
    warnings.push(line)
  })
  try {
    config(workspace(root))
  } finally {
    spy.mockRestore()
  }
  expect(warnings.join('\n')).toContain('engine.slots is slots in the engine-runtime config')
  expect(() => config(workspace(root), true)).toThrow(
    'engine.slots is slots in the engine-runtime config',
  )
})
it('initialization is explicit and refuses to overwrite project configuration', async () => {
  const root = game()
  expect((await execute('init', {}, root)).ok).toBe(true)
  expect((await execute('init', {}, root)).error?.code).toBe('DESTINATION_EXISTS')
})
