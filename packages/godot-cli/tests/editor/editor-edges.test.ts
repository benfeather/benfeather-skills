// The editor's edges, run in this process so coverage sees them: a restart with none open, a
// launcher that reopens what restart closed, and a refresh the server can't extend.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { readJson } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it, vi } from 'vitest'

import { editorProject } from '../support/editor-project.ts'
import { humanEditor, recordedCalls } from '../support/fakes.ts'
import { unhurriedS } from '../support/fixtures.ts'
import { inProcess } from '../support/in-process.ts'

// A test that runs as on Linux (likeLinux) still finds its editors among this machine's processes
vi.mock('../../src/core/process-table.ts', async (load) => {
  const { machineProcesses } = await import('../support/machine-processes.ts')
  return machineProcesses(load)
})

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

const project = (files: Readonly<Record<string, string>> = {}) =>
  editorProject((close) => {
    cleanup.push(close)
  }, files)

it('restart with no editor open opens one', async () => {
  const { root, f } = project()
  const result = await inProcess(root, 'editor restart', { timeout: unhurriedS, grace: 1 }, f.env())
  expect(result.error).toBeNull()
  expect(result.data).toMatchObject({ closed: [] })
})

it('restart refuses to open a second editor beside one its launcher reopened', async () => {
  const { root, f } = project()
  await humanEditor(f, root, { FAKE_RESPAWN: '1' })
  const result = await inProcess(root, 'editor restart', { timeout: unhurriedS, grace: 5 }, f.env())
  expect(result.error?.code).toBe('EDITOR_STILL_RUNNING')
})

it('refresh without extensions_refresh on the server still rescans the paths given', async () => {
  const { root, f } = project({ 'game/a.gd': 'extends Node\n' })
  await humanEditor(f, root)
  const env = f.env({ FAKE_FAIL: 'extensions_refresh' })
  const result = await inProcess(
    root,
    'editor refresh',
    { paths: ['game/a.gd', 'res://game/b.gd'], classWait: 1 },
    env,
  )
  expect(result.error).toBeNull()
  expect(result.data).toMatchObject({ calls: ['editor_refresh', 'editor_wait_for_idle'] })
  expect(recordedCalls(f).find((c) => c.name === 'editor_refresh')?.args).toEqual({
    file_paths: ['res://game/a.gd', 'res://game/b.gd'],
  })
  // --since names the files the working tree changed from it.
  writeFileSync(`${root}/game/a.gd`, 'extends Node2D\n')
  const since = await inProcess(root, 'editor refresh', { since: 'HEAD', classWait: 1 }, env)
  expect(since.data).toMatchObject({ paths: ['game/a.gd'] })
})

it("with no GODOT given, the editor opens with the profile's engine", async () => {
  const { root, f } = project()
  const profile = join(root, 'godot-cli.json')
  const own = readJson<object>(profile)
  writeFileSync(profile, JSON.stringify({ ...own, engine: { executable: f.godot } }))
  const result = await inProcess(
    root,
    'editor start',
    { timeout: unhurriedS },
    { ...f.env(), GODOT: undefined },
  )
  expect(result.error).toBeNull()
})
