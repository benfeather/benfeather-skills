import { git } from 'dev-runtime'
// The target moving, or going, on the remote between the checks and gh pr merge: refused, the PR
// left open, and a rerun lands the new tip.
import { afterEach, expect, it } from 'vitest'

import {
  cleanup,
  commit,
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

const merged = (r: Repos) => r.gh.calls().some(([noun, verb]) => noun === 'pr' && verb === 'merge')

/** A commit on top of the target, in origin but on no branch's ref yet: another PR's landing. */
function otherLanding(r: Repos): string {
  const sha = git(r.root, ['commit-tree', `${r.into}^{tree}`, '-p', r.into, '-m', 'Another PR'])
  git(r.root, ['push', '-q', 'origin', `${sha}:refs/heads/other`])
  return sha
}

/** Runs merge with its gate changing origin's target ref, as a landing during the checks would. */
const mergeWhileGateRuns = (r: Repos, change: string) =>
  merge(r, pr, { FAKE_GATE_DOES: `git --git-dir=${r.origin} update-ref ${change}` })

it('a target that moved on the remote after the checks is refused, the PR left open; a rerun lands it', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  const moved = otherLanding(r)
  const result = await mergeWhileGateRuns(r, `refs/heads/${r.into} ${moved}`)
  expect(result.error?.code).toBe('TARGET_MOVED')
  expect(result.error?.retryable).toBe(true)
  expect(result.error?.details).toMatchObject({ state: 'target-moved', tip: moved })
  expect(merged(r)).toBe(false)
  expect(r.gh.prs()).toMatchObject([{ state: 'OPEN' }])
  const rerun = await merge(r)
  expect(rerun.error).toBeNull()
  expect((rerun.data as MergeData).state).toBe('merged')
  expect(git(r.origin, ['merge-base', '--is-ancestor', moved, originTip(r)])).toBe('')
})

it('a target deleted on the remote after the checks is refused the same way', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  const result = await mergeWhileGateRuns(r, `-d refs/heads/${r.into}`)
  expect(result.error?.code).toBe('TARGET_MOVED')
  expect(result.error?.details).toMatchObject({ state: 'target-moved', tip: null })
  expect(merged(r)).toBe(false)
  expect(r.gh.prs()).toMatchObject([{ state: 'OPEN' }])
})
