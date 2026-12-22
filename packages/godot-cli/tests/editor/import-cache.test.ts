// The gate and an open editor: the import cache rescanned, or the editor restarted, after git.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it, vi } from 'vitest'

import { workspace } from '../../src/core/context.ts'
import { Job } from '../../src/core/jobs.ts'
import { refreshEditor } from '../../src/editor/editor.ts'
import { currentImportCache, refreshStaleImports } from '../../src/import/cache-refresh.ts'
import { editorProject } from '../support/editor-project.ts'
import { humanEditor, recordedCalls } from '../support/fakes.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  vi.unstubAllEnvs()
  for (const close of cleanup.splice(0).toReversed()) close()
})

const project = (files: Readonly<Record<string, string>> = {}) =>
  editorProject((close) => {
    cleanup.push(close)
  }, files)

it('the gate has an open editor rescan a class cache git left stale, as after a merge conflict', async () => {
  const { root, f } = project({ 'game/a.gd': 'class_name LootNumbers\nextends Resource\n' })
  await humanEditor(f, root)
  const ws = workspace(root)
  const job = new Job(ws, 'verify', {})
  cleanup.push(() => {
    job.finish('passed', null)
  })
  const ctx = (classes: string) => ({
    ws,
    env: f.env({ FAKE_CLASSES: classes }),
    signal: new AbortController().signal,
    job,
  })
  expect(await refreshStaleImports(ctx('LootNumbers=game/a.gd'), 5000)).toEqual({
    classes: ['LootNumbers'],
  })
  expect(recordedCalls(f).map((c) => c.name)).toContain('editor_refresh')
  // Current now: no second rescan.
  expect(await refreshStaleImports(ctx('LootNumbers=game/a.gd'), 5000)).toBeNull()
  writeFileSync(join(root, 'game/b.gd'), 'class_name LostGear\nextends Node\n')
  const error = await refreshStaleImports(ctx('LootNumbers=game/a.gd'), 1000).catch(
    (e: unknown) => e,
  )
  expect(error).toMatchObject({ code: 'STALE_CLASS_CACHE' })
  expect(String(error)).toContain('LostGear')
  expect(String(error)).toContain('godot-cli editor refresh')
})

it('the gate restarts an open editor whose rescan keeps deleted classes, as a real one does', async () => {
  const { root, f } = project({ 'game/a.gd': 'class_name LootNumbers\nextends Resource\n' })
  await humanEditor(f, root)
  const ws = workspace(root)
  const job = new Job(ws, 'verify', {})
  cleanup.push(() => {
    job.finish('passed', null)
  })
  // The registry lookup reads this process's own environment, as the CLI's: where its data lies
  for (const name of ['HOME', 'XDG_DATA_HOME']) vi.stubEnv(name, f.env()[name])
  // The rescan keeps Gone, whose script is deleted; the reopened editor builds its cache afresh.
  const ctx = {
    ws,
    env: f.env({
      FAKE_CLASSES: 'LootNumbers=game/a.gd,Gone=game/gone.gd',
      FAKE_START_CLASSES: 'LootNumbers=game/a.gd',
    }),
    signal: new AbortController().signal,
    job,
  }
  expect(await refreshStaleImports(ctx, 3000)).toEqual({
    classes: ['LootNumbers'],
    restarted: true,
  })
  expect(readFileSync(f.godotLog, 'utf8').match(/^editor /gmu)).toHaveLength(2)
  expect(await refreshStaleImports(ctx, 3000)).toBeNull()
}, 60_000)

it('a refresh that leaves a deleted class says the cache still lists it, and to restart', async () => {
  const { root, f } = project({ 'game/a.gd': 'class_name LootNumbers\nextends Resource\n' })
  await humanEditor(f, root)
  const ws = workspace(root)
  const job = new Job(ws, 'editor refresh', {})
  cleanup.push(() => {
    job.finish('passed', null)
  })
  const ctx = {
    ws,
    env: f.env({ FAKE_CLASSES: 'LootNumbers=game/a.gd,Gone=game/gone.gd' }),
    signal: new AbortController().signal,
    job,
  }
  const error = await refreshEditor(ctx, [], 500).catch((e: unknown) => e)
  expect(error).toMatchObject({ code: 'CLASS_CACHE_INCOMPLETE' })
  expect(String(error)).toContain('still lists deleted Gone')
  expect(String(error)).toContain('godot-cli editor restart')
})

it('without an open editor the gate leaves the class cache to its import step', async () => {
  const { root, f } = project({ 'game/a.gd': 'class_name LootNumbers\nextends Resource\n' })
  const ctx = { ws: workspace(root), env: f.env(), signal: new AbortController().signal }
  expect(await refreshStaleImports(ctx)).toBeNull()
})

it('play has an open editor rescan a stale class cache rather than import over it', async () => {
  const { root, f } = project({ 'game/a.gd': 'class_name LootNumbers\nextends Resource\n' })
  await humanEditor(f, root)
  const ws = workspace(root)
  const job = new Job(ws, 'play', {})
  cleanup.push(() => {
    job.finish('passed', null)
  })
  const ctx = {
    ws,
    env: f.env({ FAKE_CLASSES: 'LootNumbers=game/a.gd' }),
    signal: new AbortController().signal,
    job,
  }
  expect(await currentImportCache(ctx)).toEqual({ classes: ['LootNumbers'] })
  expect(recordedCalls(f).map((c) => c.name)).toContain('editor_refresh')
  expect(await currentImportCache(ctx)).toBeNull()
})
