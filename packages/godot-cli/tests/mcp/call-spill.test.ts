import { utimesSync } from 'node:fs'
import { join } from 'node:path'

import { ToolError } from 'dev-runtime'
import { expect, it } from 'vitest'

import { withSpill } from '../../src/mcp/call-spill.ts'
import { useFixtures } from '../support/fixtures.ts'

const fixture = useFixtures()

/** A checkout with a scene to save and resources beside it, one already changed before the call. */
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
  // An hour ago, so a rewrite within the test changes its modification time.
  const past = new Date(Date.now() - 3_600_000)
  utimesSync(join(f.ws.root, 'data/drafted.tres'), past, past)
  return f
}

const save = [{ name: 'editor_save_scene', arguments: { scene_path: 'res://scenes/level.tscn' } }]

it('reports the files a call wrote beyond the paths its arguments name', async () => {
  const f = project()
  const answer = await withSpill(f.ws, save, () => {
    f.write('scenes/level.tscn', '[gd_scene format=3 uid="uid://a"]\n')
    f.write('data/speed.tres', '[gd_resource format=3 uid="uid://b"]\n')
    f.write('data/drafted.tres', '[gd_resource format=3 uid="uid://c"]\n')
    f.write('data/new.tres', '[gd_resource format=3]\n')
    f.write('data/restored.tres', '[gd_resource format=3]\n')
    return Promise.resolve(['saved'])
  })
  expect(answer).toMatchObject({
    results: ['saved'],
    spill: [
      'res://data/drafted.tres',
      'res://data/new.tres',
      'res://data/restored.tres',
      'res://data/speed.tres',
    ],
    spillNote: expect.stringContaining('beyond') as unknown,
  })
})

it('reports no spill when a call writes only its targets, their sidecars and its own state', async () => {
  const f = project()
  const calls = [
    ...save,
    { name: 'script_write', arguments: { files: [{ path: 'res://scenes/hero.gd' }] } },
  ]
  const answer = await withSpill(f.ws, calls, () => {
    f.write('scenes/level.tscn', '[gd_scene format=3 uid="uid://a"]\n')
    f.write('scenes/hero.gd', 'extends Node2D\n')
    f.write('scenes/hero.gd.uid', 'uid://h\n')
    f.write('.tmp/godot-dev/hooks/editor-write', '{}')
    return Promise.resolve(['saved'])
  })
  expect(answer).toEqual({ results: ['saved'], spill: [] })
})

it("adds the spill to a failed call's details, keeping its own", async () => {
  const f = project()
  const failing = withSpill(f.ws, save, () => {
    f.write('data/speed.tres', '[gd_resource format=3 uid="uid://b"]\n')
    return Promise.reject(new ToolError('MCP_TOOL_FAILED', 'The second save failed.', { at: 1 }))
  })
  await expect(failing).rejects.toMatchObject({
    code: 'MCP_TOOL_FAILED',
    details: { at: 1, spill: ['res://data/speed.tres'] },
  })
})

it('passes a failure with no spill through as it came', async () => {
  const f = project()
  const failure = new ToolError('MCP_TOOL_FAILED', 'The save failed.')
  await expect(withSpill(f.ws, save, () => Promise.reject(failure))).rejects.toBe(failure)
})

it('answers the results alone for a project without its own Git repository', async () => {
  const f = project()
  const answer = await withSpill({ ...f.ws, hasGit: false }, save, () => {
    f.write('data/speed.tres', '[gd_resource format=3 uid="uid://b"]\n')
    return Promise.resolve(['saved'])
  })
  expect(answer).toEqual({ results: ['saved'] })
})
