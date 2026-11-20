// A merge onto an integration branch (--into): GitHub ignores the body's Closes lines there, and the
// branch's worktree goes when it lands, so merge closes the issues and keeps evidence in main's .tmp.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { defined } from '../../support/fixtures.ts'
import {
  cleanup,
  commit,
  integration,
  merge,
  pr,
  repos,
  type MergeData,
} from '../../support/merge-repos.ts'

afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

it('--into closes the issues still open, naming the PR and branch, and pins evidence in main', async () => {
  const r = repos()
  const spec = integration(r)
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  mkdirSync(join(r.wt, '.tmp'))
  writeFileSync(join(r.wt, '.tmp/shot.png'), 'png')
  const result = await merge(
    r,
    { ...pr, closes: [34, 35], into: 'spec', evidence: ['.tmp/shot.png'], as: 'x' },
    { FAKE_GH_CLOSED: '35' },
  )
  expect(result.error).toBeNull()
  // Closed by hand once, with a comment naming the PR and the integration branch; #35 was closed.
  expect((result.data as MergeData).closed).toEqual([34])
  const [closed, ...more] = r.gh.closed()
  expect(more).toEqual([])
  expect(closed).toMatchObject({ number: 34 })
  expect(defined(closed).comment).toMatch(/#1\b.*spec|spec.*#1\b/u)
  // The evidence outlives spec's worktree: it is in the main checkout's .tmp, as the PR body says.
  expect(existsSync(join(r.root, '.tmp/evidence/x/shot.png'))).toBe(true)
  expect(existsSync(join(spec, '.tmp/evidence/x'))).toBe(false)
  expect(defined(r.gh.prs()[0]).body).toContain('pinned at `.tmp/evidence/x/shot.png`')
})

it('--into closes nothing a rerun after the land closed already', async () => {
  const r = repos()
  integration(r)
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  const first = await merge(r, { ...pr, into: 'spec', keep: true })
  expect((first.data as MergeData).closed).toEqual([34])
  // The branch is in spec already: the rerun pulls, finds #34 closed, and leaves it alone.
  const again = await merge(r, { closes: [34], into: 'spec' })
  expect(again.error).toBeNull()
  expect((again.data as MergeData).closed).toEqual([])
  expect(r.gh.closed().map((c) => c.number)).toEqual([34])
})
