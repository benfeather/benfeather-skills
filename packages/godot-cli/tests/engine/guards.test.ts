import { ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'
import { z } from 'zod'

import { Job } from '../../src/core/jobs.ts'
import { execute } from '../../src/core/operations.ts'
import { importProject, ensureImportCache } from '../../src/engine/godot.ts'
import { classCacheDrift, describeDrift, onlyRemoved } from '../../src/import/class-cache.ts'
import { loadOperations } from '../../src/registry.ts'
import { cache, fakeEngine, fakeEditor } from '../support/fake-engine.ts'
import { defined, fixture, inNamespace, withProcfs } from '../support/fixtures.ts'

await loadOperations()

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})
function setup(initial: Readonly<Record<string, string>> = {}) {
  const f = fixture({ 'project.godot': '[application]\n', ...initial })
  cleanup.push(f.close)
  return f
}
it('the class cache scan finds new, moved and removed classes, and skips hidden and .gdignore folders', () => {
  const f = setup({
    'a.gd': 'class_name Alpha\nextends Node\n',
    'b.gd': '@tool\nclass_name Beta extends Node\n',
    'tools/.gdignore': '',
    'tools/hidden.gd': 'class_name Hidden\n',
    '.notes/draft.gd': 'class_name Draft\n',
    'addons/x/plugin.gd': 'class_name Plugin\n',
  })
  expect(classCacheDrift(f.ws)?.missing.map((d) => d.name)).toEqual(['Alpha', 'Beta'])
  f.write(
    '.godot/global_script_class_cache.cfg',
    cache([
      ['Alpha', 'a.gd'],
      ['Beta', 'b.gd'],
      ['Plugin', 'addons/x/plugin.gd'],
    ]),
  )
  expect(classCacheDrift(f.ws)).toBeNull()
  f.write('c.gd', 'class_name HivePlanner\n')
  f.write(
    '.godot/global_script_class_cache.cfg',
    cache([
      ['Alpha', 'old/a.gd'],
      ['Gone', 'gone.gd'],
      ['Beta', 'b.gd'],
    ]),
  )
  expect(classCacheDrift(f.ws)).toEqual({
    missing: [
      { name: 'Alpha', path: 'a.gd', cached: 'old/a.gd' },
      { name: 'HivePlanner', path: 'c.gd', cached: null },
    ],
    removed: [{ name: 'Gone', path: 'gone.gd' }],
  })
  const drift = defined(classCacheDrift(f.ws))
  expect(describeDrift(drift)).toBe(
    'still lists deleted Gone and lists Alpha at its old path and lacks HivePlanner',
  )
  expect(onlyRemoved(drift)).toBe(false)
})

it('a cache left with only deleted classes is what a rescan keeps and a restart drops', () => {
  const f = setup({
    'a.gd': 'class_name Alpha\nextends Node\n',
    'b.gd': '@tool\nclass_name Beta extends Node\n',
    'c.gd': 'class_name HivePlanner\n',
  })
  f.write(
    '.godot/global_script_class_cache.cfg',
    cache([
      ['Alpha', 'a.gd'],
      ['Beta', 'b.gd'],
      ['HivePlanner', 'c.gd'],
      ['Gone', 'gone.gd'],
      ['Lost', 'lost.gd'],
    ]),
  )
  const deleted = defined(classCacheDrift(f.ws))
  expect(onlyRemoved(deleted)).toBe(true)
  expect(describeDrift(deleted)).toBe('still lists deleted Gone, Lost')
  expect(
    describeDrift({ missing: [{ name: 'New', path: 'n.gd', cached: null }], removed: [] }),
  ).toBe('lacks New')
})

withProcfs('a stale class cache fails fast while an editor has the checkout open', async () => {
  const f = setup({ 'a.gd': 'class_name HivePlanner\n' })
  // Any process whose command line reads as an editor on this checkout counts as one.
  cleanup.push(await fakeEditor(f.ws.root))
  const ctx = { ws: f.ws, env: ownEnv(), signal: new AbortController().signal }
  const error = await ensureImportCache(ctx).catch((e: unknown) => e)
  expect(error).toMatchObject({ code: 'STALE_CLASS_CACHE' })
  expect(String(error)).toContain('HivePlanner')
  expect(String(error)).toContain('godot-cli editor refresh')
})

withProcfs(
  'import with an editor open only checks that the editor imported every asset',
  async () => {
    const f = setup({ 'icon.png.import': 'dest_files=["res://.godot/imported/icon.ctex"]\n' })
    cleanup.push(await fakeEditor(f.ws.root))
    const ctx = { ws: f.ws, env: ownEnv(), signal: new AbortController().signal }
    const error = await importProject(ctx).catch((e: unknown) => e)
    expect(error).toMatchObject({ code: 'EDITOR_IMPORT_PENDING', details: ['icon.png.import'] })
    f.write('.godot/imported/icon.ctex', '')
    expect(await importProject(ctx)).toMatchObject({ skipped: true })
  },
)

inNamespace('a stale class cache is imported before the run and reported', async () => {
  const f = setup({ 'a.gd': 'class_name HivePlanner\n' })
  f.write('fresh_cache.cfg', cache([['HivePlanner', 'a.gd']]))
  const godot = fakeEngine(f.ws.root)
  const job = new Job(f.ws, 'fixture', {})
  cleanup.push(() => {
    job.finish('passed', null)
  })
  const ctx = {
    ws: f.ws,
    env: { ...ownEnv(), GODOT: godot, ENGINE_RUNTIME_JOB_DIR: job.directory },
    signal: new AbortController().signal,
    job,
  }
  expect(await ensureImportCache(ctx)).toEqual({ imported: true, classes: ['HivePlanner'] })
  expect(classCacheDrift(f.ws)).toBeNull()
  expect(await ensureImportCache(ctx)).toBeNull()
})

/**
 * A fixture with the stand-in engine as GODOT, for operations that start it.
 * @param initial - The initial.
 * @returns A fixture with the stand-in engine as GODOT, for operations that start it.
 */
function withEngine(initial: Readonly<Record<string, string>>) {
  const f = setup(initial)
  ownEnv()['GODOT'] = fakeEngine(f.ws.root)
  cleanup.push(() => {
    delete ownEnv()['GODOT']
  })
  return f
}

inNamespace(
  'engine run fails on a script error Godot exits 0 after, unless errors are allowed',
  async () => {
    const f = withEngine({ 'script_error.gd': 'extends SceneTree\n' })
    const forward = ['--headless', '--path', '.', '-s', 'res://script_error.gd']
    const failed = await execute('engine run', { forward }, f.ws.root)
    expect(failed.error?.code).toBe('ENGINE_ERROR')
    expect(failed.error?.message).toContain('SCRIPT ERROR: Invalid call')
    expect(
      z.looseObject({ errors: z.array(z.string()) }).parse(defined(failed.error).details).errors,
    ).toHaveLength(1)
    const allowed = await execute('engine run', { forward, allowErrors: true }, f.ws.root)
    expect(allowed.ok).toBe(true)
  },
  60_000,
)

inNamespace(
  'engine run stops at a script error rather than wait out its timeout',
  async () => {
    const f = withEngine({ 'error_then_hang.gd': 'extends SceneTree\n' })
    const forward = ['--headless', '--path', '.', '-s', 'res://error_then_hang.gd']
    const failed = await execute('engine run', { forward, timeout: 20 }, f.ws.root)
    expect(failed.error?.code).toBe('ENGINE_ERROR')
    expect(failed.error?.message).toContain('SCRIPT ERROR: Invalid access')
  },
  60_000,
)

inNamespace(
  'engine run stops a run that finds no display, naming --headless as the way out',
  async () => {
    // The fake logs the failed display whatever its arguments; --headless keeps the test off Xvfb.
    const f = withEngine({ 'no_display.gd': 'extends SceneTree\n' })
    const forward = ['--headless', '--path', '.', '-s', 'res://no_display.gd']
    const failed = await execute(
      'engine run',
      { forward, timeout: 20, allowErrors: true },
      f.ws.root,
    )
    expect(failed.error?.code).toBe('DISPLAY_UNAVAILABLE')
    expect(failed.error?.message).toContain('--headless')
    expect(
      z.looseObject({ timedOut: z.boolean() }).parse(defined(failed.error).details).timedOut,
    ).toBe(false)
  },
  60_000,
)

inNamespace(
  'engine run loads a -s script once the autoloads are up, so a class naming one compiles',
  async () => {
    const f = withEngine({ 'reads_autoload.gd': 'extends SceneTree\n' })
    const forward = ['--headless', '--path', '.', '-s', 'res://reads_autoload.gd', '--', 'shots']
    const result = await execute('engine run', { forward }, f.ws.root)
    expect(result.error).toBeNull()
    expect(z.looseObject({ output: z.string() }).parse(result.data).output).toContain(
      'ran res://reads_autoload.gd with shots',
    )
  },
  60_000,
)

inNamespace(
  'engine run runs Godot on the checkout itself, so its saves change the checkout',
  async () => {
    const f = withEngine({
      '.godot/cache.cfg': 'cache\n',
      'root.tres': 'old\n',
      'data/item.tres': 'old\n',
    })
    const forward = ['--headless', '--path', '.', '-s', 'res://save_resources.gd']
    expect((await execute('engine run', { forward }, f.ws.root)).ok).toBe(true)
    expect(f.changes()).toEqual([
      ' M .godot/cache.cfg',
      ' M data/item.tres',
      ' M project.godot',
      ' M root.tres',
      '?? data/new.tres',
      '?? root_new.tres',
    ])
  },
  60_000,
)
