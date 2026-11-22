// merge's removal of a landed worktree: the ignored scratch a worker left there outlives it.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import type { MergeReport } from '../../../src/extensions/merge/merge-target.ts'
import { mergeText } from '../../../src/extensions/merge/merge-text.ts'
import { defined } from '../../support/fixtures.ts'
import { cleanup, commit, merge, pr, repos } from '../../support/merge-repos.ts'

afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

const write = (path: string, text: string) => {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, text)
}

it("ignored scratch moves to the evidence folder's scratch/ before the worktree goes", async () => {
  const r = repos()
  commit(r.wt, '.gitignore', '.tmp/\n.godot/\n*.log\n')
  // A worker's patch and probe, saved for the next agent, and a log beside the game's code.
  write(join(r.wt, '.tmp/830/fix.patch'), 'patch')
  write(join(r.wt, 'game/probe.log'), 'probe')
  // Rebuilt or adopted, not scratch: the import cache and godot-dev's own state.
  write(join(r.wt, '.godot/uid_cache.bin'), 'cache')
  write(join(r.wt, '.tmp/godot-dev/locks/x'), 'lock')
  const result = await merge(r, { ...pr, as: '830' })
  expect(result.error).toBeNull()
  expect(existsSync(r.wt)).toBe(false)
  const kept = join(r.root, '.tmp/evidence/830/scratch')
  expect(readFileSync(join(kept, '.tmp/830/fix.patch'), 'utf8')).toBe('patch')
  expect(readFileSync(join(kept, 'game/probe.log'), 'utf8')).toBe('probe')
  expect(existsSync(join(kept, '.godot'))).toBe(false)
  expect(existsSync(join(kept, '.tmp/godot-dev'))).toBe(false)
  const report = result.data as MergeReport
  expect(report.scratch).toEqual({
    keptIn: kept,
    paths: expect.arrayContaining(['.tmp/830', 'game/probe.log']) as unknown,
  })
  expect(mergeText(report)).toContain(kept)
})

it('a worktree with no scratch reports none', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  const result = await merge(r, pr)
  expect(result.error).toBeNull()
  expect((result.data as MergeReport).scratch).toBeUndefined()
})

it('a scratch folder holding its own .gitignore moves once, whole, beside the rest', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  // Ruff's cache ignores itself, so git lists the folder and each entry in it.
  write(join(r.wt, '.ruff_cache/.gitignore'), '*\n')
  write(join(r.wt, '.ruff_cache/CACHEDIR.TAG'), 'tag')
  write(join(r.wt, '.ruff_cache/0.17.4/cache'), 'cache')
  write(join(r.wt, '.tmp/830/fix.patch'), 'patch')
  write(join(r.wt, '.tmp/godot-dev/locks/x'), 'lock')
  const result = await merge(r, { ...pr, as: '830' })
  expect(result.error).toBeNull()
  expect(existsSync(r.wt)).toBe(false)
  const kept = join(r.root, '.tmp/evidence/830/scratch')
  expect(readFileSync(join(kept, '.ruff_cache/0.17.4/cache'), 'utf8')).toBe('cache')
  expect(readFileSync(join(kept, '.ruff_cache/.gitignore'), 'utf8')).toBe('*\n')
  expect(readFileSync(join(kept, '.tmp/830/fix.patch'), 'utf8')).toBe('patch')
  const { paths } = defined((result.data as MergeReport).scratch)
  // No path sits inside another, so each is moved once.
  expect(paths.filter((p) => paths.some((q) => p.startsWith(`${q}/`)))).toEqual([])
})
