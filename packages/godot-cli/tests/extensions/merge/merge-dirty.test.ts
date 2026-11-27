// Uncommitted work: the landing checkout's stops merge only on the paths the branch changes; the
// branch worktree's stops it before its gate, as its checks would judge what merge doesn't push.
import { chmodSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { git } from 'dev-runtime'
import { afterEach, expect, it } from 'vitest'

import {
  cleanup,
  commit,
  gateRuns,
  ghCalls,
  land,
  merge,
  originTip,
  pr,
  repos,
} from '../../support/merge-repos.ts'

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
  expect(ghCalls(r)).toEqual([])
})

it('a rename staged through git mv in the main checkout, from a path the branch changes, stops the merge', async () => {
  const r = repos()
  commit(r.wt, 'game/a.gd', 'extends Node3D\n')
  git(r.root, ['mv', 'game/a.gd', 'game/moved.gd'])
  const result = await merge(r, pr)
  expect(result.error?.code).toBe('UNCOMMITTED_CHANGES')
  expect(result.error?.details).toMatchObject({ files: ['game/a.gd'] })
  expect(ghCalls(r)).toEqual([])
})

it('uncommitted changes in the worktree stop the merge before it starts', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  writeFileSync(join(r.wt, 'game/b.gd'), 'extends Node2D\n')
  const head = git(r.root, ['rev-parse', 'HEAD'])
  const result = await merge(r, pr)
  expect(result.error?.code).toBe('UNCOMMITTED_CHANGES')
  expect(git(r.root, ['rev-parse', 'HEAD'])).toBe(head)
  expect(ghCalls(r)).toEqual([])
})

it('an untracked file stops the merge before its gate, named', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  writeFileSync(join(r.wt, 'notes.txt'), 'never added')
  const tip = originTip(r)
  const result = await merge(r, pr)
  expect(result.error?.code).toBe('UNCOMMITTED_CHANGES')
  expect(result.error?.details).toMatchObject({ files: ['notes.txt'] })
  expect(gateRuns(r)).toEqual([])
  expect(originTip(r)).toBe(tip)
})

it("an edit to a tracked input of merge's checks (the profile) stops it before its gate, named as uncommitted", async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  writeFileSync(join(r.wt, 'godot-dev.json'), '{"version":1}\n')
  const tip = originTip(r)
  const result = await merge(r, pr)
  // The clean check covers every tracked file, inputs among them; INPUT_NOT_COMMITTED is for the
  // inputs it can't see, which git ignores or a sparse checkout leaves out.
  expect(result.error?.code).toBe('UNCOMMITTED_CHANGES')
  expect(result.error?.details).toMatchObject({ files: ['godot-dev.json'] })
  expect(gateRuns(r)).toEqual([])
  expect(originTip(r)).toBe(tip)
})

it('a staged edit whose file is restored on disk stops the merge before its gate, named', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  writeFileSync(join(r.wt, 'game/b.gd'), 'extends Node2D\n')
  git(r.wt, ['add', 'game/b.gd'])
  writeFileSync(join(r.wt, 'game/b.gd'), 'extends Node\n')
  const result = await merge(r, pr)
  expect(result.error?.code).toBe('UNCOMMITTED_CHANGES')
  expect(result.error?.details).toMatchObject({ files: ['game/b.gd'] })
  expect(gateRuns(r)).toEqual([])
})

/** A merge of branch agent whose gate runs `does` in the worktree; asserts nothing landed. */
async function gateDoes(does: string) {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  const tip = originTip(r)
  const result = await merge(r, pr, { FAKE_GATE_DOES: does })
  expect(originTip(r)).toBe(tip)
  expect(r.gh.prs()).toEqual([])
  expect(git(r.origin, ['branch', '--list', 'agent'])).toBe('')
  return result
}

it('a file the gate leaves untracked stops the merge before its push, named', async () => {
  const result = await gateDoes('echo stray > notes.txt')
  expect(result.error?.code).toBe('UNCOMMITTED_CHANGES')
  expect(result.error?.message).toContain('The gate left')
  expect(result.error?.details).toMatchObject({ files: ['notes.txt'] })
})

it('a tracked file the gate edits, staged or not, stops the merge before its push', async () => {
  const edited = await gateDoes('echo edited > game/b.gd')
  expect(edited.error?.details).toMatchObject({ files: ['game/b.gd'] })
  const staged = await gateDoes('echo edited > game/b.gd && git add game/b.gd')
  expect(staged.error?.details).toMatchObject({ files: ['game/b.gd'] })
  const restored = await gateDoes(
    'echo edited > game/b.gd && git add game/b.gd && git show HEAD:game/b.gd > game/b.gd',
  )
  expect(restored.error?.details).toMatchObject({ files: ['game/b.gd'] })
})

it('a commit the gate makes stops the merge before its push', async () => {
  const result = await gateDoes('git commit -q --allow-empty -m hook')
  expect(result.error?.code).toBe('HEAD_MOVED')
})

it('a file the GUT step leaves untracked stops the merge before its push, named', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  const result = await merge(r, pr, { FAKE_TEST_DOES: 'echo stray > notes.txt' })
  expect(result.error?.code).toBe('UNCOMMITTED_CHANGES')
  expect(result.error?.message).toContain('Its GUT tests left')
  expect(r.gh.prs()).toEqual([])
})

it('a commit hook that amends the merge into a commit the gate fails stops it, nothing pushed', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  land(r, 'game/c.gd', 'extends Node\n')
  // The staged merge passed its hooks; then one amends a file into the commit, and leaves it clean.
  const hook = join(r.root, '.git/hooks/post-commit')
  const amend =
    'echo broken > game/broken.gd && git add game/broken.gd && git commit -q --amend --no-edit'
  writeFileSync(hook, `#!/bin/sh\n[ -e game/broken.gd ] || { ${amend}; }\n`)
  chmodSync(hook, 0o755)
  const tip = originTip(r)
  // The stand-in gate fails the tree it is started on when that holds the file.
  const fails = '! git cat-file -e "$GODOT_DEV_PINNED_TREE:game/broken.gd" 2>/dev/null'
  const result = await merge(r, pr, { FAKE_GATE_DOES: fails })
  expect(git(r.wt, ['status', '--porcelain'])).toBe('')
  expect(git(r.wt, ['show', 'HEAD:game/broken.gd'])).toBe('broken')
  expect(result.error?.code).toBe('GATE_FAILED')
  expect(originTip(r)).toBe(tip)
  expect(r.gh.prs()).toEqual([])
  expect(git(r.origin, ['branch', '--list', 'agent'])).toBe('')
})
