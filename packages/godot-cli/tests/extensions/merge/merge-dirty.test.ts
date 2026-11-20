// The landing checkout's uncommitted changes: merge refuses only on the paths the branch changes.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { git } from 'dev-runtime'
import { afterEach, expect, it } from 'vitest'

import { cleanup, commit, merge, originTip, pr, repos } from '../../support/merge-repos.ts'

afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

it("the main checkout's uncommitted edits the branch doesn't touch stay in place through the merge", async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  writeFileSync(join(r.root, 'game/a.gd'), 'extends Node2D\n')
  const result = await merge(r, pr)
  expect(result.error).toBeNull()
  expect(git(r.root, ['rev-parse', 'HEAD'])).toBe(originTip(r))
  expect(readFileSync(join(r.root, 'game/a.gd'), 'utf8')).toBe('extends Node2D\n')
})

it('an uncommitted edit in the main checkout to a path the branch changes stops the merge, named', async () => {
  const r = repos()
  commit(r.wt, 'game/a.gd', 'extends Node3D\n')
  writeFileSync(join(r.root, 'game/a.gd'), 'extends Node2D\n')
  const head = git(r.root, ['rev-parse', 'HEAD'])
  const result = await merge(r, pr)
  expect(result.error?.code).toBe('UNCOMMITTED_CHANGES')
  expect(result.error?.message).toContain('game/a.gd')
  expect(result.error?.details).toMatchObject({ files: ['game/a.gd'] })
  expect(git(r.root, ['rev-parse', 'HEAD'])).toBe(head)
  expect(r.gh.calls()).toEqual([])
})
