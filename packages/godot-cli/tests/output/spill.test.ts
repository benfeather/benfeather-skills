// An operation's spill: the files it changed beyond what it was asked to write, which its result
// carries and its text names as "also changed: N files" (benfeather/dotfiles#258).
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { ToolError, type Result } from '@benfeather-skills/engine-runtime'
import { expect, it, onTestFinished } from 'vitest'

import { workspace } from '../../src/core/context.ts'
import { renderResult } from '../../src/core/render.ts'
import { callTargets } from '../../src/mcp/call-targets.ts'
import { withSpill } from '../../src/output/spill.ts'
import { useFixtures } from '../support/fixtures.ts'

const fixture = useFixtures()

/**
 * A checkout with a scene to save and resources beside it, one already changed before the act.
 * @returns A checkout with a scene to save and resources beside it, one already changed before the
 *   act.
 */
function project() {
  const f = fixture({
    'scenes/level.tscn': '[gd_scene format=3]\n',
    'scenes/hero.gd': 'extends Node\n',
    'data/speed.tres': '[gd_resource format=3]\n',
    'data/drafted.tres': '[gd_resource format=3]\n',
    'data/restored.tres': '[gd_resource format=3]\n',
  })
  f.write('data/drafted.tres', '[gd_resource format=3]\n; a draft\n')
  f.write('data/restored.tres', '[gd_resource format=3]\n; a draft\n')
  return f
}

const save = callTargets([
  { name: 'editor_save_scene', arguments: { scene_path: 'res://scenes/level.tscn' } },
])

it('lists each file changed beyond the targets, a draft rewritten or restored among them', async () => {
  const f = project()
  const answer = await withSpill(f.ws, save, () => {
    f.write('scenes/level.tscn', '[gd_scene format=3 uid="uid://a"]\n')
    f.write('data/speed.tres', '[gd_resource format=3 uid="uid://b"]\n')
    f.write('data/drafted.tres', '[gd_resource format=3 uid="uid://c"]\n')
    f.write('data/new.tres', '[gd_resource format=3]\n')
    f.write('data/restored.tres', '[gd_resource format=3]\n')
    return Promise.resolve({ results: ['saved'] })
  })
  expect(answer).toEqual({
    results: ['saved'],
    alsoChanged: ['data/drafted.tres', 'data/new.tres', 'data/restored.tres', 'data/speed.tres'],
  })
})

it('adds nothing when only the targets, their sidecars and godot-cli state changed', async () => {
  const f = project()
  const targets = callTargets([
    { name: 'editor_save_scene', arguments: { scene_path: 'res://scenes/level.tscn' } },
    { name: 'script_write', arguments: { files: [{ path: 'res://scenes/hero.gd' }] } },
  ])
  const answer = await withSpill(f.ws, targets, () => {
    f.write('scenes/level.tscn', '[gd_scene format=3 uid="uid://a"]\n')
    f.write('scenes/hero.gd', 'extends Node2D\n')
    f.write('scenes/hero.gd.uid', 'uid://h\n')
    f.write('.tmp/godot-cli/hooks/editor-write', '{}')
    return Promise.resolve({ results: ['saved'] })
  })
  expect(answer).toEqual({ results: ['saved'] })
})

it("adds the spill to a failure's details, keeping its own, and passes one with none as it came", async () => {
  const f = project()
  const failing = withSpill(f.ws, save, () => {
    f.write('data/speed.tres', '[gd_resource format=3 uid="uid://b"]\n')
    return Promise.reject(new ToolError('MCP_TOOL_FAILED', 'The second save failed.', { at: 1 }))
  })
  await expect(failing).rejects.toMatchObject({
    code: 'MCP_TOOL_FAILED',
    details: { at: 1, alsoChanged: ['data/speed.tres'] },
  })
  // Details that are no object are kept under their own key.
  const plain = withSpill(f.ws, save, () => {
    f.write('data/speed.tres', '[gd_resource format=3 uid="uid://c"]\n')
    return Promise.reject(new ToolError('MCP_TOOL_FAILED', 'The save failed.', 'save 2'))
  })
  await expect(plain).rejects.toMatchObject({
    details: { details: 'save 2', alsoChanged: ['data/speed.tres'] },
  })
  const failure = new ToolError('MCP_TOOL_FAILED', 'The save failed.')
  await expect(withSpill(f.ws, save, () => Promise.reject(failure))).rejects.toBe(failure)
})

it('lists the spill of a project in a subfolder of its repository from its own root', async () => {
  const f = fixture({
    'game/project.godot': 'config_version=5\n',
    'game/scenes/level.tscn': '[gd_scene format=3]\n',
    'game/data/speed.tres': '[gd_resource format=3]\n',
    'tools/notes.md': '# Notes\n',
  })
  const ws = workspace(join(f.ws.root, 'game'))
  const answer = await withSpill(ws, save, () => {
    f.write('game/scenes/level.tscn', '[gd_scene format=3 uid="uid://a"]\n')
    f.write('game/data/speed.tres', '[gd_resource format=3 uid="uid://b"]\n')
    f.write('game/data/new.tres', '[gd_resource format=3]\n')
    f.write('tools/notes.md', '# Notes, beside the project\n')
    return Promise.resolve({ results: ['saved'] })
  })
  expect(answer).toEqual({ results: ['saved'], alsoChanged: ['data/new.tres', 'data/speed.tres'] })
})

it('tells no spill for a project in no Git repository', async () => {
  const root = mkdtempSync(join(tmpdir(), 'no-git-'))
  onTestFinished(() => {
    rmSync(root, { recursive: true, force: true })
  })
  writeFileSync(join(root, 'project.godot'), 'config_version=5\n')
  const answer = await withSpill(workspace(root), save, () => {
    writeFileSync(join(root, 'speed.tres'), '[gd_resource format=3]\n')
    return Promise.resolve({ results: ['saved'] })
  })
  expect(answer).toEqual({ results: ['saved'] })
})

/**
 * A result of `data`, as an operation's run gives it.
 * @param data - The data.
 * @param ok - Whether it passed.
 * @returns A result of `data`, as an operation's run gives it.
 */
const result = (data: unknown, ok = true): Result => ({
  version: 1,
  ok,
  operation: 'import',
  jobId: null,
  data: ok ? data : null,
  error: ok
    ? null
    : { code: 'IMPORT_FAILED', message: 'It failed.', details: data, retryable: false },
})

it('the text ends with also changed and each path, and says nothing when nothing spilled', () => {
  const spilled = renderResult(result({ imported: true, alsoChanged: ['a.tres', 'b.tres'] }), '')
  expect(spilled.split('\n').slice(-3)).toEqual(['also changed: 2 files', '  a.tres', '  b.tres'])
  expect(spilled).not.toContain('alsoChanged')
  expect(renderResult(result({ imported: true }), '')).not.toContain('also changed')
  const failed = renderResult(result({ attempts: 2, alsoChanged: ['a.tres'] }, false), '')
  expect(failed).toContain('also changed: 1 file\n')
})
