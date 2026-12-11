// Uncommitted work in the branch's worktree stops merge check before its gate, as its checks would
// judge what a landing doesn't push.
import { chmodSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { git } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'

import { cleanup, commit, gateRuns, land, merge, repos } from '../../support/merge-repos.ts'

afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

it('uncommitted changes in the worktree stop the merge before it starts', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  writeFileSync(join(r.wt, 'game/b.gd'), 'extends Node2D\n')
  const head = git(r.root, ['rev-parse', 'HEAD'])
  const result = await merge(r)
  expect(result.error?.code).toBe('UNCOMMITTED_CHANGES')
  expect(git(r.root, ['rev-parse', 'HEAD'])).toBe(head)
})

it('an untracked file stops the merge before its gate, named', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  writeFileSync(join(r.wt, 'notes.txt'), 'never added')
  const result = await merge(r)
  expect(result.error?.code).toBe('UNCOMMITTED_CHANGES')
  expect(result.error?.details).toMatchObject({ files: ['notes.txt'] })
  expect(gateRuns(r)).toEqual([])
})

it("an edit to a tracked input of merge's checks (the profile) stops it before its gate, named as uncommitted", async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  writeFileSync(join(r.wt, 'godot-cli.json'), '{"version":1}\n')
  const result = await merge(r)
  // The clean check covers every tracked file, inputs among them; INPUT_NOT_COMMITTED is for the
  // inputs it can't see, which git ignores or a sparse checkout leaves out.
  expect(result.error?.code).toBe('UNCOMMITTED_CHANGES')
  expect(result.error?.details).toMatchObject({ files: ['godot-cli.json'] })
  expect(gateRuns(r)).toEqual([])
})

it('a staged edit whose file is restored on disk stops the merge before its gate, named', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  writeFileSync(join(r.wt, 'game/b.gd'), 'extends Node2D\n')
  git(r.wt, ['add', 'game/b.gd'])
  writeFileSync(join(r.wt, 'game/b.gd'), 'extends Node\n')
  const result = await merge(r)
  expect(result.error?.code).toBe('UNCOMMITTED_CHANGES')
  expect(result.error?.details).toMatchObject({ files: ['game/b.gd'] })
  expect(gateRuns(r)).toEqual([])
})

/**
 * A check of branch agent whose gate runs `does` in the worktree.
 * @param does - The does.
 * @returns A check of branch agent whose gate runs `does` in the worktree.
 */
async function gateDoes(does: string) {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  const result = await merge(r, {}, { FAKE_GATE_DOES: does })
  return result
}

it('a file the gate leaves untracked stops the merge before its verdict, named', async () => {
  const result = await gateDoes('echo stray > notes.txt')
  expect(result.error?.code).toBe('UNCOMMITTED_CHANGES')
  expect(result.error?.message).toContain('The gate left')
  expect(result.error?.details).toMatchObject({ files: ['notes.txt'] })
})

it('a tracked file the gate edits, staged or not, stops the merge before its verdict', async () => {
  const edited = await gateDoes('echo edited > game/b.gd')
  expect(edited.error?.details).toMatchObject({ files: ['game/b.gd'] })
  const staged = await gateDoes('echo edited > game/b.gd && git add game/b.gd')
  expect(staged.error?.details).toMatchObject({ files: ['game/b.gd'] })
  const restored = await gateDoes(
    'echo edited > game/b.gd && git add game/b.gd && git show HEAD:game/b.gd > game/b.gd',
  )
  expect(restored.error?.details).toMatchObject({ files: ['game/b.gd'] })
})

it('a commit the gate makes stops the merge before its verdict', async () => {
  const result = await gateDoes('git commit -q --allow-empty -m hook')
  expect(result.error?.code).toBe('HEAD_MOVED')
})

it('a file the GUT step leaves untracked stops the merge before its verdict, named', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  const result = await merge(r, {}, { FAKE_TEST_DOES: 'echo stray > notes.txt' })
  expect(result.error?.code).toBe('UNCOMMITTED_CHANGES')
  expect(result.error?.message).toContain('Its GUT tests left')
})

it('a commit hook that amends the merge into a commit the gate fails stops it', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  land(r, 'game/c.gd', 'extends Node\n')
  // The staged merge passed its hooks; then one amends a file into the commit, and leaves it clean.
  const hook = join(r.root, '.git/hooks/post-commit')
  const amend =
    'echo broken > game/broken.gd && git add game/broken.gd && git commit -q --amend --no-edit'
  writeFileSync(hook, `#!/bin/sh\n[ -e game/broken.gd ] || { ${amend}; }\n`)
  chmodSync(hook, 0o755)
  // The stand-in gate fails the tree it is started on when that holds the file.
  const fails = '! git cat-file -e "$GODOT_CLI_PINNED_TREE:game/broken.gd" 2>/dev/null'
  const result = await merge(r, {}, { FAKE_GATE_DOES: fails })
  expect(git(r.wt, ['status', '--porcelain'])).toBe('')
  expect(git(r.wt, ['show', 'HEAD:game/broken.gd'])).toBe('broken')
  expect(result.error?.code).toBe('GATE_FAILED')
})
