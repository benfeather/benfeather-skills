import { git } from 'dev-runtime'
// The branch's PR found in every state: open is taken up, merged has landed, and closed without
// merging is refused unless the branch is in the target already.
import { afterEach, expect, it } from 'vitest'

import {
  branchExists,
  cleanup,
  commit,
  ghCalls,
  merge,
  type MergeData,
  originTip,
  pr,
  repos,
  type Repos,
} from '../../support/merge-repos.ts'

afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

/** A branch with a commit, whose PR a first run left open awaiting the human's sign-off. */
async function waiting(): Promise<Repos> {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  expect(((await merge(r, { ...pr, humanCheck: true })).data as MergeData).state).toBe(
    'awaiting-human',
  )
  return r
}

const remoteBranch = (r: Repos) =>
  git(r.origin, ['for-each-ref', '--format=%(objectname)', 'refs/heads/agent'])

it('a PR closed without merging is refused, naming it; nothing pushed and no PR opened', async () => {
  const r = await waiting()
  r.gh.edit(1, { state: 'CLOSED', labels: [] })
  commit(r.wt, 'game/c.gd', 'extends Node\n')
  const pushed = remoteBranch(r)
  const before = ghCalls(r).length
  const result = await merge(r)
  expect(result.error?.code).toBe('PR_CLOSED')
  expect(result.error?.message).toContain('gh pr reopen 1')
  expect(result.error?.details).toMatchObject({ state: 'pr-closed', pr: 1 })
  expect(remoteBranch(r)).toBe(pushed)
  expect(r.gh.prs()).toHaveLength(1)
  expect(ghCalls(r)).toHaveLength(before)
})

it('an open PR is taken up as before: merged once signed off, no second PR', async () => {
  const r = await waiting()
  r.gh.edit(1, { labels: [] })
  const result = await merge(r)
  expect(result.error).toBeNull()
  expect((result.data as MergeData).state).toBe('merged')
  expect(r.gh.prs()).toMatchObject([{ state: 'MERGED' }])
})

/** Lands the branch's pushed head on origin's target by hand, as a merge on GitHub would. */
function mergeByHand(r: Repos): void {
  git(r.root, ['fetch', '-q', 'origin'])
  git(r.root, ['merge', '-q', '--no-ff', '-m', 'Merged by hand', 'origin/agent'])
  git(r.root, ['push', '-q', 'origin', r.into])
}

it('a merged PR has landed: the rerun pulls and cleans up, merging and opening nothing', async () => {
  const r = await waiting()
  mergeByHand(r)
  r.gh.edit(1, { state: 'MERGED' })
  // Work after the merge keeps the branch out of the target, so only the PR's state says it landed.
  commit(r.wt, 'game/c.gd', 'extends Node\n')
  const before = ghCalls(r).length
  const result = await merge(r)
  expect(result.error).toBeNull()
  expect((result.data as MergeData).state).toBe('merged')
  expect(ghCalls(r)).toHaveLength(before)
  expect(r.gh.prs()).toHaveLength(1)
  expect(branchExists(r)).toBe(true)
})

it('a closed PR whose branch is in the target already has landed', async () => {
  const r = await waiting()
  mergeByHand(r)
  r.gh.edit(1, { state: 'CLOSED' })
  const result = await merge(r)
  expect(result.error).toBeNull()
  expect((result.data as MergeData).state).toBe('merged')
  expect(r.gh.prs()).toHaveLength(1)
  expect(git(r.root, ['rev-parse', 'HEAD'])).toBe(originTip(r))
  expect(branchExists(r)).toBe(false)
})
