// A merge's pull: the main checkout fast-forwards to the merged PR under the checkout lease, then
// refreshes (merge-refresh.ts).

import { join } from 'node:path'

import { git, ToolError } from 'dev-runtime'

import { changeSet } from '../../change/change-set.ts'
import { claim } from '../../core/claim.ts'
import { withTurn } from '../../core/engine-admission.ts'
import type { Context } from '../../core/operations.ts'
import { refreshAfterMerge } from './merge-refresh.ts'
import { gitStep, tail } from './merge-steps.ts'
import type { MergeInput, MergeReport } from './merge-target.ts'

/**
 * Fetches the remote's branch into its remote-tracking ref, then fast-forwards the checked-out
 * branch to it: unlike git pull, whose fetch may move the checked-out branch under its own feet.
 */
async function fastForward(ctx: Context, report: MergeReport) {
  const fetched = await gitStep(ctx, ctx.ws.root, ['fetch', report.remote], 'git_fetch_merged')
  if (fetched.exitCode !== 0) return fetched
  return gitStep(
    ctx,
    ctx.ws.root,
    ['merge', '--ff-only', '--no-edit', `${report.remote}/${report.into}`],
    'git_pull',
  )
}

/** Fast-forwards the main checkout to the merged PR under the checkout lease, then refreshes. */
export async function pullMerged(
  ctx: Context,
  input: MergeInput,
  report: MergeReport,
): Promise<MergeReport> {
  const held = await claim(
    join(ctx.ws.state, 'locks/workspace'),
    'merge',
    ctx.signal,
    input.wait * 1000,
  )
  try {
    const from = git(ctx.ws.root, ['rev-parse', 'HEAD'])
    const result = await fastForward(ctx, report)
    if (result.exitCode !== 0)
      throw new ToolError(
        'PULL_FAILED',
        `The PR is merged, but ${report.into} didn't fast-forward to ${report.remote}/${report.into}: land its own commits as a PR, git pull, then run merge ${report.branch} again to clean up.`,
        { ...report, output: tail(result.output) },
      )
    ctx.job?.adoptSources()
    const to = git(ctx.ws.root, ['rev-parse', 'HEAD'])
    const changed = changeSet(ctx.ws, { kind: 'between', from, to }).paths.map(
      (change) => change.path,
    )
    // In a turn holding the lease, so the fresh process that refreshes takes it as handed over.
    const refresh = input.noRefresh
      ? null
      : await withTurn({ ...ctx, checkout: held }, { operation: 'merge' }, (now) =>
          refreshAfterMerge(now, changed, input.classWait * 1000),
        )
    const next =
      input.noRefresh && changed.length > 0
        ? `Pulled without a refresh: run extensions_refresh, editor_refresh on ${changed.join(' ')} and editor_wait_for_idle yourself.`
        : report.next
    return { ...report, pulled: { from, to }, refresh, next }
  } finally {
    held.release()
  }
}
