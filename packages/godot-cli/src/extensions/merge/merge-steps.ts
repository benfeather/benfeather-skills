import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { git, ToolError, run, type ProcessResult } from 'dev-runtime'

import { toolRoot } from '../../core/config.ts'
import { gitPath, workspace } from '../../core/context.ts'
import { type Context, jobOf } from '../../core/operations.ts'
import { requireSetup } from '../../core/setup-state.ts'
import { mergeScenarios, type ScenarioChoice } from './merge-scenarios.ts'
import {
  conflictError,
  succeeds,
  unfinishedFiles,
  type BranchUpdate,
  type MergeInput,
  type MergeReport,
} from './merge-target.ts'

/** The remote's copy of the main checkout's branch. */
const upstream = (report: MergeReport) => `${report.remote}/${report.into}`

/** The end of a failed step's output, for its error's details. */
export const tail = (output: string): string => output.slice(-4000)

/** Refuses when the worktree at root holds uncommitted changes to tracked files: what names it. */
function assertCommitted(root: string, what: string): void {
  const left = git(root, ['status', '--porcelain', '--untracked-files=no'])
  if (left)
    throw new ToolError('UNCOMMITTED_CHANGES', `${what} has uncommitted changes; nothing merged.`, {
      root,
      files: left.split('\n'),
    })
}

/**
 * Refuses when the checkout at root (what names it) holds uncommitted changes to a tracked path the
 * branch changes, as git pull would; its other uncommitted changes stay in place through the
 * merge.
 */
export function assertUntouched(root: string, what: string, branch: string): void {
  const paths = (args: readonly string[]) =>
    new Set(git(root, ['diff', '--name-only', '--no-renames', ...args]).split('\n'))
  const changed = paths([`HEAD...${branch}`])
  const files = [...paths(['HEAD'])].filter((path) => path !== '' && changed.has(path))
  if (files.length > 0)
    throw new ToolError(
      'UNCOMMITTED_CHANGES',
      `${what} has uncommitted changes to ${files.join(', ')}, which ${branch} changes; nothing merged. Commit or stash them, then run merge again.`,
      { root, files },
    )
}

/** Runs git with args in cwd, logged as `step` (its log name, or that with its own timeout). */
export function gitStep(
  ctx: Context,
  cwd: string,
  args: readonly string[],
  step: string | Readonly<{ name: string; timeoutMs: number }>,
): Promise<ProcessResult> {
  const { name, timeoutMs } = typeof step === 'string' ? { name: step, timeoutMs: 300_000 } : step
  return run(['git', ...args], {
    cwd,
    env: ctx.env,
    signal: ctx.signal,
    timeoutMs,
    log: jobOf(ctx).log(name),
    maxOutput: 200_000,
  })
}

/** Commits the merge in progress in the worktree; its pre-commit hook runs the gate there. */
async function commitThroughGate(ctx: Context, report: MergeReport, worktree: string) {
  const files = unfinishedFiles(worktree)
  if (files.conflicts.length > 0 || files.unstaged.length > 0)
    throw conflictError(report, worktree, files)
  const result = await gitStep(ctx, worktree, ['commit', '--no-edit'], {
    name: 'git_commit',
    timeoutMs: 1_800_000,
  })
  if (result.exitCode !== 0)
    throw new ToolError(
      'MERGE_COMMIT_FAILED',
      `The gate (most likely) refused the merge of ${report.remote}/${report.into} into ${report.branch}; the merge is still staged in ${worktree} and nothing was pushed. Fix it there, git commit --no-edit, then run merge ${report.branch} again.`,
      { state: 'gate-failed', worktree, log: result.log, output: tail(result.output) },
    )
}

/** This godot-dev's command line; GODOT_DEV_SELF replaces it, as tests do with a fake gate. */
const self = (ctx: Context): string[] => {
  const replaced = ctx.env['GODOT_DEV_SELF']
  return replaced === undefined || replaced === ''
    ? [process.execPath, join(toolRoot, 'src/cli.ts')]
    : [replaced]
}

/** Runs godot-dev with args in the worktree, failing with code and state, nothing pushed. */
async function worktreeRun(
  ctx: Context,
  report: MergeReport,
  worktree: string,
  failure: Readonly<{
    args: readonly string[]
    code: string
    state: string
    what: string
    log: string
  }>,
): Promise<void> {
  const result = await run([...self(ctx), ...failure.args, '--quiet'], {
    cwd: worktree,
    env: ctx.env,
    signal: ctx.signal,
    timeoutMs: 1_800_000,
    log: jobOf(ctx).log(failure.log),
    maxOutput: 200_000,
  })
  if (result.exitCode !== 0)
    throw new ToolError(
      failure.code,
      `${failure.what} failed on ${report.branch} in ${worktree}; nothing was pushed. Fix it there, commit, then run merge ${report.branch} again.`,
      { state: failure.state, worktree, log: result.log, output: tail(result.output) },
    )
}

/** Runs the gate (godot-dev verify) in the worktree, on a branch that needs no merge commit. */
const runGate = (ctx: Context, report: MergeReport, worktree: string) =>
  worktreeRun(ctx, report, worktree, {
    args: ['verify'],
    code: 'GATE_FAILED',
    state: 'gate-failed',
    what: 'The gate',
    log: 'verify',
  })

/**
 * Plays the scenarios the branch's diff calls for in the worktree (merge-scenarios.ts), when its
 * profile has a smoke suite: the one Godot check a branch passes before it lands.
 */
async function runScenarios(
  ctx: Context,
  input: MergeInput,
  report: MergeReport,
  worktree: string,
): Promise<ScenarioChoice | null> {
  const choice = mergeScenarios(ctx, worktree, upstream(report), {
    forced: input.smoke,
    suite: input.suite,
  })
  if (choice === null || choice.scenarios.length === 0) return choice
  // scenario run picks each one's render: checks headless, a recipe that takes shots on the GPU.
  const names =
    choice.suite !== null && choice.addedSuite === undefined ? [choice.suite] : choice.scenarios
  await worktreeRun(ctx, report, worktree, {
    args: ['scenario', 'run', ...names],
    code: 'SMOKE_FAILED',
    state: 'smoke-failed',
    what: `Its scenarios (${choice.scenarios.join(', ')}; ${choice.reason})`,
    log: 'smoke',
  })
  return choice
}

/** The branch's worktree, which merging master in or running the gate needs. */
function needWorktree(report: MergeReport, why: string): string {
  if (report.worktree === null)
    throw new ToolError(
      'MERGE_NEEDS_WORKTREE',
      `${report.branch} has no worktree to ${why} in: git worktree add one on it, then run merge again.`,
    )
  return report.worktree
}

/** Starts master's merge into the worktree's branch: true when it left one to commit. */
async function startMerge(ctx: Context, report: MergeReport, worktree: string): Promise<boolean> {
  const result = await gitStep(
    ctx,
    worktree,
    ['merge', '--no-commit', '--no-edit', upstream(report)],
    'git_merge',
  )
  if (result.exitCode !== 0) {
    const files = unfinishedFiles(worktree)
    if (files.conflicts.length > 0) throw conflictError(report, worktree, files)
    throw new ToolError(
      'MERGE_FAILED',
      `git merge of ${upstream(report)} failed; nothing merged.`,
      result,
    )
  }
  return existsSync(gitPath(worktree, 'MERGE_HEAD'))
}

/** Commits a merge an earlier run left in the worktree, or checks it holds no uncommitted work. */
async function finishPending(ctx: Context, report: MergeReport, worktree: string) {
  if (!existsSync(gitPath(worktree, 'MERGE_HEAD'))) {
    assertCommitted(worktree, worktree)
    return false
  }
  await commitThroughGate(ctx, report, worktree)
  return true
}

/**
 * Fetches the remote's copy of the main checkout's branch: the report as already landed when the
 * branch is in it (its PR merged by an earlier run), else null.
 */
export async function fetchLanded(ctx: Context, report: MergeReport): Promise<MergeReport | null> {
  const fetched = await gitStep(
    ctx,
    ctx.ws.root,
    ['fetch', report.remote, report.into],
    'git_fetch',
  )
  if (fetched.exitCode !== 0)
    throw new ToolError(
      'FETCH_FAILED',
      `git fetch ${report.remote} ${report.into} failed.`,
      fetched,
    )
  if (!succeeds(ctx.ws.root, ['merge-base', '--is-ancestor', report.branch, upstream(report)]))
    return null
  const tip = git(ctx.ws.root, ['rev-parse', report.branch])
  return { ...report, update: { state: 'already landed', from: tip, to: tip } }
}

/**
 * Brings the remote's copy of the main checkout's branch, fetched, into the branch, committing the
 * merge through the gate in the branch's worktree, so the tree pushed is the tree that passed; a
 * branch holding it already runs the gate there, even if pushed (its agent may have pushed it), as
 * a tree that passed before passes again at once. Either way the scenarios its diff calls for play
 * there before the push, a pass on that tree likewise reused. A merge an earlier run left in
 * progress there (a conflict since resolved and added) is committed first.
 */
export async function updateBranch(
  ctx: Context,
  input: MergeInput,
  report: MergeReport,
): Promise<MergeReport> {
  const from = git(ctx.ws.root, ['rev-parse', report.branch])
  const worktree = report.worktree
  const update = (state: BranchUpdate['state'], scenarios: ScenarioChoice | null) => ({
    ...report,
    update: { state, from, to: git(ctx.ws.root, ['rev-parse', report.branch]) },
    scenarios,
  })
  // The gate and the scenarios import the worktree: refused before the merge starts, not after.
  if (worktree !== null) requireSetup(workspace(worktree))
  let committed = worktree !== null && (await finishPending(ctx, report, worktree))
  if (!succeeds(ctx.ws.root, ['merge-base', '--is-ancestor', upstream(report), report.branch])) {
    const at = needWorktree(report, `merge ${upstream(report)}`)
    if (await startMerge(ctx, report, at)) await commitThroughGate(ctx, report, at)
    committed = true
  } else if (!committed) await runGate(ctx, report, needWorktree(report, 'run the gate'))
  const scenarios = await runScenarios(
    ctx,
    input,
    report,
    needWorktree(report, 'play its scenarios'),
  )
  return update(committed ? 'merge commit' : 'up to date', scenarios)
}

export async function pushBranch(ctx: Context, report: MergeReport): Promise<MergeReport> {
  const result = await gitStep(
    ctx,
    ctx.ws.root,
    ['push', report.remote, `refs/heads/${report.branch}`],
    'git_push',
  )
  if (result.exitCode !== 0)
    throw new ToolError('PUSH_FAILED', `The push of ${report.branch} failed; no PR opened.`, {
      ...report,
      output: tail(result.output),
    })
  return {
    ...report,
    pushed: {
      remote: report.remote,
      branch: report.branch,
      commit: git(ctx.ws.root, ['rev-parse', report.branch]),
    },
  }
}
