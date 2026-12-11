import { chmodSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it, vi } from 'vitest'

import { exportPresets } from '../../src/builds/builds.ts'
import { mark } from '../../src/change/mark.ts'
import { config, projectConfigSchema } from '../../src/core/config.ts'
import { workspace } from '../../src/core/context.ts'
import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { scenarioWorker, type ScenarioWork } from '../../src/scenario/copies.ts'
import { defined, scratch } from '../support/fixtures.ts'

await loadOperations()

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
it('export names and outputs come from the Godot preset file', () => {
  expect(
    exportPresets(
      '[preset.0]\nname="Windows Desktop"\nplatform="Windows Desktop"\nexport_path="../build/my_game.exe"\n[preset.0.options]\nname="not a preset"\n[preset.1]\nname="Browser"\nplatform="Web"\n',
    ),
  ).toEqual([
    { name: 'Windows Desktop', file: 'my_game.exe' },
    { name: 'Browser', file: 'game.html' },
  ])
})
it('scenario supervision preserves per-copy diagnostics on compile failure', async () => {
  const root = game()
  const executable = join(root, 'fake-engine')
  writeFileSync(
    executable,
    `#!${process.execPath}\nconsole.log('SCRIPT ERROR: Parse Error: fixture');process.exit(1)\n`,
  )
  chmodSync(executable, 0o755)
  const directory = join(root, '.tmp/scenario')
  mkdirSync(directory, { recursive: true })
  const work: ScenarioWork = {
    executable,
    godotArgs: [],
    project: root,
    network: defined(
      projectConfigSchema.parse({
        scenarios: { manifest: 'recipes.json', runner: 'driver.gd' },
      }).scenarios,
    ),
    recipe: {
      script: 'case.gd',
      args: [],
      alone: false,
      early: 0,
      late: null,
      lateWait: 1,
      covers: [],
    },
    args: [],
    directory,
    port: 25000,
    // The deadline every copy ends by: far above the fake's instant exit, so load only slows it.
    timeout: 60,
    startup: 60,
    render: 'headless',
  }
  const result = (await scenarioWorker(work, ownEnv(), new AbortController().signal)) as {
    copies: { ok: boolean; errors: string[] }[]
    error?: string
  }
  expect(result.copies[0]?.ok).toBe(false)
  expect(result.copies[0]?.errors[0]).toContain('Parse Error')
  expect(result.error).toBeDefined()
  expect(readFileSync(join(directory, 'host.log'), 'utf8')).toContain('fixture')
})
