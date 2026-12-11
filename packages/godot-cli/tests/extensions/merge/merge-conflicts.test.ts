// The target's merge into the branch: a conflict left for the agent to resolve and the rerun that
// commits it, a gate that refuses the merge commit, a merge git can't start, and a branch merely
// behind.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { git } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'

import { workspace } from '../../../src/core/context.ts'
import { mergeTarget } from '../../../src/extensions/merge/merge-target.ts'
import { cleanup, commit, land, merge, repos, type MergeData } from '../../support/merge-repos.ts'

afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

/**
 * A branch and its target that each changed game/a.gd their own way.
 * @returns A branch and its target that each changed game/a.gd their own way.
 */
function conflicting() {
  const r = repos()
  commit(r.wt, 'game/a.gd', 'extends Node2D\n')
  land(r, 'game/a.gd', 'extends Node3D\n')
  return r
}

it('a conflict is left in progress, named; changed again after its add, it is named again', async () => {
  const r = conflicting()
  const first = await merge(r)
  expect(first.error?.code).toBe('MERGE_CONFLICT')
  expect(first.error?.details).toMatchObject({ state: 'conflicted' })
  expect(first.error?.message).toContain('Conflicted: game/a.gd')
  writeFileSync(join(r.wt, 'game/a.gd'), 'extends Node\n')
  git(r.wt, ['add', 'game/a.gd'])
  writeFileSync(join(r.wt, 'game/a.gd'), 'extends Node2D\n')
  const second = await merge(r)
  expect(second.error?.code).toBe('MERGE_CONFLICT')
  expect(second.error?.message).toContain('Changed but not added: game/a.gd')
  expect(second.error?.message).not.toContain('Conflicted')
})

it('a conflict resolved and added is committed by the next run, which then checks the branch', async () => {
  const r = conflicting()
  await merge(r)
  writeFileSync(join(r.wt, 'game/a.gd'), 'extends Node\n')
  git(r.wt, ['add', 'game/a.gd'])
  const result = await merge(r)
  expect(result.error).toBeNull()
  expect(git(r.wt, ['rev-parse', '-q', '--verify', 'HEAD^2'])).not.toBe('')
})

it('a merge commit the commit hooks refuse stays staged, gate-failed', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  land(r, 'game/c.gd', 'extends Node\n')
  writeFileSync(join(r.root, '.git/hooks/pre-commit'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
  const result = await merge(r)
  expect(result.error?.code).toBe('MERGE_COMMIT_FAILED')
  expect(result.error?.details).toMatchObject({ state: 'gate-failed' })
  expect(git(r.wt, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'])).not.toBe('')
})

it('a merge git cannot start, with no conflict, fails with nothing merged', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  land(r, 'game/c.gd', 'extends Node\n')
  const gitDir = git(r.wt, ['rev-parse', '--absolute-git-dir'])
  writeFileSync(join(gitDir, 'index.lock'), '')
  const result = await merge(r)
  expect(result.error?.code).toBe('MERGE_FAILED')
})

it('a branch merely behind its target fast-forwards, with no merge commit', async () => {
  const r = repos()
  land(r, 'game/c.gd', 'extends Node\n')
  const result = await merge(r)
  expect(result.error).toBeNull()
  expect((result.data as MergeData).checked).toBe(git(r.root, ['rev-parse', 'HEAD']))
})

it('a main checkout on no branch needs --into', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  git(r.root, ['checkout', '-q', '--detach'])
  const result = await merge(r)
  expect(result.error?.code).toBe('DETACHED_HEAD')
})

it('a checkout outside git has no branch to check', () => {
  const r = repos()
  const ws = { ...workspace(r.root), gitRoot: null }
  expect(() => mergeTarget(ws, 'agent', undefined)).toThrow(
    expect.objectContaining({ code: 'GIT_REQUIRED' }),
  )
})
