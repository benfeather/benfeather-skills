// An operation's spill: the files it changed beyond what it was asked to write, which its result
// carries and its text names as "also changed: N files" (benfeather/dotfiles#258).
import { ToolError, type Result } from 'dev-runtime'
import { expect, it } from 'vitest'

import { renderResult } from '../../src/core/render.ts'
import { callTargets } from '../../src/mcp/call-targets.ts'
import { withSpill } from '../../src/output/spill.ts'
import { useFixtures } from '../support/fixtures.ts'

const fixture = useFixtures()

/** A checkout with a scene to save and resources beside it, one already changed before the act. */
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

it('adds nothing when only the targets, their sidecars and godot-dev state changed', async () => {
  const f = project()
  const targets = callTargets([
    { name: 'editor_save_scene', arguments: { scene_path: 'res://scenes/level.tscn' } },
    { name: 'script_write', arguments: { files: [{ path: 'res://scenes/hero.gd' }] } },
  ])
  const answer = await withSpill(f.ws, targets, () => {
    f.write('scenes/level.tscn', '[gd_scene format=3 uid="uid://a"]\n')
    f.write('scenes/hero.gd', 'extends Node2D\n')
    f.write('scenes/hero.gd.uid', 'uid://h\n')
    f.write('.tmp/godot-dev/hooks/editor-write', '{}')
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
  const failure = new ToolError('MCP_TOOL_FAILED', 'The save failed.')
  await expect(withSpill(f.ws, save, () => Promise.reject(failure))).rejects.toBe(failure)
})

it('tells no spill for a project without its own Git repository', async () => {
  const f = project()
  const answer = await withSpill({ ...f.ws, hasGit: false }, save, () => {
    f.write('data/speed.tres', '[gd_resource format=3 uid="uid://b"]\n')
    return Promise.resolve({ results: ['saved'] })
  })
  expect(answer).toEqual({ results: ['saved'] })
})

/** A result of `data`, as an operation's run gives it. */
const result = (data: unknown, ok = true): Result =>
  ({
    ok,
    operation: 'import',
    jobId: null,
    data: ok ? data : null,
    error: ok ? null : { code: 'IMPORT_FAILED', message: 'It failed.', details: data },
  }) as Result

it('the text ends with also changed and each path, and says nothing when nothing spilled', () => {
  const spilled = renderResult(result({ imported: true, alsoChanged: ['a.tres', 'b.tres'] }), '')
  expect(spilled.split('\n').slice(-3)).toEqual(['also changed: 2 files', '  a.tres', '  b.tres'])
  expect(spilled).not.toContain('alsoChanged')
  expect(renderResult(result({ imported: true }), '')).not.toContain('also changed')
  const failed = renderResult(result({ attempts: 2, alsoChanged: ['a.tres'] }, false), '')
  expect(failed).toContain('also changed: 1 file\n')
})
