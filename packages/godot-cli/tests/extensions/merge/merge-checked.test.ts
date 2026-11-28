import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { git } from 'dev-runtime'
import { afterEach, expect, it } from 'vitest'

import { workspace } from '../../../src/core/context.ts'
import { Job } from '../../../src/core/jobs.ts'
import type { Context } from '../../../src/core/operations.ts'
import { assertLandsChecked } from '../../../src/extensions/merge/merge-checks.ts'
import { pushChecked } from '../../../src/extensions/merge/merge-steps.ts'
import type { MergeReport } from '../../../src/extensions/merge/merge-target.ts'
// oxlint-disable-next-line import/max-dependencies -- godot-dev's Job is no longer dev-runtime's (#350).
import { scratch } from '../../support/fixtures.ts'

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** A repository with a target tip, a branch commit on it, and a commit beside the target. */
function history() {
  mkdirSync(scratch, { recursive: true })
  const root = mkdtempSync(join(scratch, 'checked-'))
  made.push(root)
  git(root, ['init', '-q', '-b', 'master'])
  const commit = (file: string) => {
    writeFileSync(join(root, file), file)
    git(root, ['add', file])
    git(root, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', file])
    return git(root, ['rev-parse', 'HEAD'])
  }
  const base = commit('base')
  const target = commit('target')
  const checked = commit('checked')
  git(root, ['checkout', '-q', '-b', 'side', base])
  const beside = commit('beside')
  return { root, target, checked, beside }
}

/** A report whose checks judged `checked` against `target`, not yet pushed. */
const report = (checked: string, target: string): MergeReport => ({
  state: null,
  branch: 'agent',
  into: 'master',
  remote: 'origin',
  worktree: null,
  evidence: [],
  update: { state: 'merge commit', from: checked, to: checked, target },
  tests: null,
  scenarios: null,
  pushed: null,
  pr: null,
  pulled: null,
  refresh: null,
  removed: null,
  closed: [],
  adoptedJobs: [],
  warnings: [],
  next: null,
})

/** The branch `agent` set at `commit`. */
const branchAt = (root: string, commit: string) => {
  git(root, ['branch', '-f', 'agent', commit])
}

it('the checked commit, still the branch and holding the target it ran against, is pushed', () => {
  const { root, target, checked } = history()
  branchAt(root, checked)
  expect(assertLandsChecked(root, report(checked, target))).toBe(checked)
})

it('a branch that moved after its checks is refused UNCHECKED_HEAD', () => {
  const { root, target, checked } = history()
  branchAt(root, target)
  expect(() => assertLandsChecked(root, report(checked, target))).toThrow(
    expect.objectContaining({ code: 'UNCHECKED_HEAD' }),
  )
})

it("a checked commit lacking the target's tip it was checked against is refused", () => {
  const { root, target, beside } = history()
  branchAt(root, beside)
  expect(() => assertLandsChecked(root, report(beside, target))).toThrow(
    expect.objectContaining({ code: 'TARGET_NOT_IN_HEAD' }),
  )
})

/** The history with a bare remote `origin`, and a context that pushes from it. */
function withRemote() {
  const h = history()
  const remote = mkdtempSync(join(scratch, 'remote-'))
  made.push(remote)
  git(remote, ['init', '-q', '--bare'])
  git(h.root, ['remote', 'add', 'origin', remote])
  const ws = workspace(h.root)
  const ctx: Context = {
    ws,
    env: process.env,
    signal: new AbortController().signal,
    job: new Job(ws, 'merge', {}),
  }
  const remoteBranch = () =>
    git(remote, ['for-each-ref', '--format=%(objectname)', 'refs/heads/agent'])
  return { ...h, ctx, remoteBranch }
}

it('the push sends the checked commit and the report names it', async () => {
  const { root, target, checked, ctx, remoteBranch } = withRemote()
  branchAt(root, checked)
  const pushed = await pushChecked(ctx, report(checked, target))
  expect(pushed.pushed).toEqual({ remote: 'origin', branch: 'agent', commit: checked })
  expect(remoteBranch()).toBe(checked)
})

it('a branch that moved after its checks is never pushed', async () => {
  const { root, target, checked, ctx, remoteBranch } = withRemote()
  git(root, ['checkout', '-q', '-b', 'agent', checked])
  writeFileSync(join(root, 'later'), 'later')
  git(root, ['add', 'later'])
  git(root, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'later'])
  await expect(pushChecked(ctx, report(checked, target))).rejects.toMatchObject({
    code: 'UNCHECKED_HEAD',
  })
  expect(remoteBranch()).toBe('')
})
