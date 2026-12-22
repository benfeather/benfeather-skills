// Import's edges: a checkout outside git, an error logged last, a post-import script that's gone.
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { restoreInvalidImports } from '../../src/import/invalid-imports.ts'
import { readImportLog } from '../../src/import/log.ts'
import { attemptFailure } from '../../src/import/attempt.ts'
import { seedImportCache } from '../../src/import/seed-import-cache.ts'
import { planPostImportScripts } from '../../src/import/post-import-scripts.ts'
import { useFixtures } from '../support/fixtures.ts'

const setup = useFixtures()

it('a checkout outside git has no index to restore an invalidated .import file from', () => {
  expect(restoreInvalidImports({ ...setup({}).ws, gitRoot: null })).toEqual([])
})

it('an error whose location is the last line of the log keeps its location', () => {
  const log = readImportLog(
    'ERROR: Cannot load res://art/a.png.\n   at: load (res://tools/import.gd:12)',
    [],
  )
  expect(log.errors).toEqual([
    expect.objectContaining({
      files: expect.arrayContaining(['res://tools/import.gd:12']) as unknown,
    }),
  ])
})

it('a post-import script that is gone is reimported every time, with no hash planned for it', () => {
  const f = setup({
    'art/a.glb': 'glb',
    'art/a.glb.import': '[params]\nimport_script/path="res://tools/missing.gd"\n',
  })
  const plan = planPostImportScripts(f.ws, f.ws.root)
  expect(plan.recording).toEqual([{ script: 'res://tools/missing.gd', sources: ['art/a.glb'] }])
  expect(plan.planned.size).toBe(0)
})

it('an import attempt that was stopped says whether it hung, where, and what it logged first', () => {
  const result = { command: ['godot'], exitCode: 143, output: '', timedOut: true, log: null }
  const limits = { stallMs: 90_000, totalMs: 7_200_000 }
  const error = 'ERROR: Cannot load res://art/a.png.\n'
  const stuck = readImportLog(`${error}[  52% ] reimport | rock.glb\n`, [])
  expect(attemptFailure(result, stuck, { stalled: true, limits })).toMatch(
    /^hung, .* 90 s \(last at rock\.glb\): .*art\/a\.png/u,
  )
  const between = readImportLog(error, [])
  expect(attemptFailure(result, between, { stalled: false, limits })).toMatch(
    /^was still advancing .* 7200 s: .*art\/a\.png/u,
  )
})

it('a checkout git lists as no worktree seeds its import from none', () => {
  const f = setup({ 'game/a.gd': 'extends Node\n' })
  const folder = join(f.ws.root, 'game')
  expect(
    seedImportCache({ ...f.ws, root: folder, gitRoot: folder }, join(f.ws.root, '.tmp/p')),
  ).toBeUndefined()
})
