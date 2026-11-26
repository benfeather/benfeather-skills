// A merge's pull and refresh: the main checkout fast-forwards to the merged PR, then the open editor
// rereads the merged files, or the project imports them.

import { join } from 'node:path'

import { changeSet, git, ToolError } from 'dev-runtime'

import { claim } from '../../core/claim.ts'
import { withTurn } from '../../core/engine-admission.ts'
import type { Context } from '../../core/operations.ts'
import { openEditors, refreshOrRestartEditor } from '../../editor/editor.ts'
import { importProject } from '../../engine/godot.ts'
import { freshResult } from '../../mcp/fresh.ts'
import { gitStep, tail } from './merge-steps.ts'
import type { MergeInput, MergeRefresh, MergeReport } from './merge-target.ts'

/** Whether a merge changed the code or profile this process loaded. */
const changesToolkit = (changed: readonly string[]) =>
  changed.some((path) =>
    /^(?:tools\/|asset_tools\/repo\/|godot-dev\.json$|package\.json$)/u.test(path),
  )

/** The refresh run by the merged toolkit, in a fresh process that takes over this one's lease. */
async function freshRefresh(
  ctx: Context,
  changed: readonly string[],
  classWaitMs: number,
): Promise<MergeRefresh> {
  const editor = openEditors(ctx.ws).length > 0
  const result = await freshResult(
    ctx.ws,
    editor ? 'editor refresh' : 'import',
    editor ? { paths: changed, classWait: classWaitMs / 1000 } : {},
    { signal: ctx.signal, env: ctx.env },
  )
  if (result.error !== null)
    return { failed: { code: result.error.code, message: result.error.message } }
  return editor ? { editor: result.data } : { import: result.data }
}

/** Has the editor reread the merged files, or the project import them. */
async function refreshAfterMerge(
  ctx: Context,
  changed: readonly string[],
  classWaitMs: number,
): Promise<MergeRefresh> {
  // A merge that brings new tools or a new profile key refreshes with them, not with this process.
  if (changesToolkit(changed)) return freshRefresh(ctx, changed, classWaitMs)
  // Either failure leaves the merge to the gate, which names any class or import still missing.
  try {
    return openEditors(ctx.ws).length > 0
      ? { editor: await refreshOrRestartEditor(ctx, [...changed], classWaitMs) }
      : { import: await importProject(ctx) }
  } catch (error) {
    return {
      failed:
        error instanceof ToolError ? { code: error.code, message: error.message } : String(error),
    }
  }
}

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
