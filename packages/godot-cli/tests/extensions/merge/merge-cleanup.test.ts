// merge's cleanup once GitHub merged the PR: a step that fails warns, and the rest still run.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import type { MergeReport } from '../../../src/extensions/merge/merge-target.ts'
import { mergeText } from '../../../src/extensions/merge/merge-text.ts'
import { defined } from '../../support/fixtures.ts'
import {
  branchExists,
  cleanup,
  commit,
  integration,
  merge,
  pr,
  repos,
  type Repos,
} from '../../support/merge-repos.ts'

afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

const onOrigin = (r: Repos): boolean =>
  Bun.spawnSync(['git', 'rev-parse', '--verify', '--quiet', 'refs/heads/agent'], { cwd: r.origin })
    .exitCode === 0

it('a scratch move that fails keeps the worktree and its branch, warns, and the rest runs', async () => {
  const r = repos()
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  mkdirSync(join(r.wt, '.tmp/830'), { recursive: true })
  writeFileSync(join(r.wt, '.tmp/830/fix.patch'), 'patch')
  // A file where the scratch folder goes: the move can't make it.
  mkdirSync(join(r.root, '.tmp/evidence/830'), { recursive: true })
  writeFileSync(join(r.root, '.tmp/evidence/830/scratch'), 'in the way')
  const result = await merge(r, { ...pr, as: '830' })
  expect(result.error).toBeNull()
  const report = result.data as MergeReport
  expect(report.state).toBe('merged')
  expect(report.warnings.map((w) => w.step)).toEqual(['worktree'])
  expect(mergeText(report)).toContain(defined(report.warnings[0]).message)
  // The scratch the move couldn't keep stays where it was, with its worktree and branch.
  expect(readFileSync(join(r.wt, '.tmp/830/fix.patch'), 'utf8')).toBe('patch')
  expect(branchExists(r)).toBe(true)
  expect(report.removed).toBeNull()
  // The steps after it still ran.
  expect(onOrigin(r)).toBe(false)
  expect(report.pruned).toBeDefined()
})

it('an issue close and a remote branch delete that fail warn, and the worktree still goes', async () => {
  const r = repos()
  integration(r)
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  // The origin refuses to delete a branch, as a protected one would.
  const hook = join(r.origin, 'hooks/pre-receive')
  writeFileSync(
    hook,
    '#!/bin/sh\nwhile read -r _ new _; do [ "$new" = 0000000000000000000000000000000000000000 ] && exit 1; done\nexit 0\n',
  )
  chmodSync(hook, 0o755)
  const result = await merge(r, { ...pr, into: 'spec' }, { FAKE_GH_CLOSE_FAILS: 'all' })
  expect(result.error).toBeNull()
  const report = result.data as MergeReport
  expect(report.state).toBe('merged')
  expect(report.warnings.map((w) => w.step)).toEqual(['close-issues', 'remote-branch'])
  expect(report.closed).toEqual([])
  expect(onOrigin(r)).toBe(true)
  expect(existsSync(r.wt)).toBe(false)
  expect(branchExists(r)).toBe(false)
})

it('a close that fails warns naming its issue, and the other issues still close', async () => {
  const r = repos()
  integration(r)
  commit(r.wt, 'game/b.gd', 'extends Node\n')
  const result = await merge(
    r,
    { ...pr, into: 'spec', closes: [34, 35] },
    { FAKE_GH_CLOSE_FAILS: '34' },
  )
  expect(result.error).toBeNull()
  const report = result.data as MergeReport
  expect(report.state).toBe('merged')
  expect(report.warnings).toHaveLength(1)
  expect(defined(report.warnings[0]).message).toMatch(/^left #34 open: /u)
  expect(report.closed).toEqual([35])
})
