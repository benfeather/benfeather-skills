// The issues a PR into an integration branch closes: GitHub acts on a body's Closes #n only when the
// PR's base is the repository's default branch, so merge closes them itself everywhere else.
import { z } from 'zod'

import type { Context } from '../../core/operations.ts'
import { cleanupStep } from './merge-cleanup.ts'
import { ghOk } from './merge-pr.ts'
import type { MergeInput, MergeReport } from './merge-target.ts'

const repoView = z.object({ defaultBranchRef: z.object({ name: z.string() }) })
const issueView = z.object({ state: z.string() })

const isOpen = (ctx: Context, issue: number): boolean =>
  issueView.parse(JSON.parse(ghOk(ctx, ['issue', 'view', String(issue), '--json', 'state'])))
    .state === 'OPEN'

const defaultBranch = (ctx: Context): string =>
  repoView.parse(JSON.parse(ghOk(ctx, ['repo', 'view', '--json', 'defaultBranchRef'])))
    .defaultBranchRef.name

/** Closes one issue when it is still open, adding it to the report's closed field. */
function closeOne(ctx: Context, issue: number, comment: string, report: MergeReport): MergeReport {
  if (!isOpen(ctx, issue)) return report
  ghOk(ctx, ['issue', 'close', String(issue), '--comment', comment])
  return { ...report, closed: [...report.closed, issue] }
}

/**
 * Closes each issue the landed branch closes that is still open, with a comment naming its PR and
 * the branch it landed on, when that branch isn't the default one; GitHub closes them otherwise. A
 * cleanup step (cleanupStep): gh failing on the repository warns naming every issue, and on one
 * issue warns naming that issue, while the rest are still closed.
 *
 * @returns The report, its closed field naming the issues this run closed.
 */
export async function closeIssues(
  ctx: Context,
  input: MergeInput,
  report: MergeReport,
): Promise<MergeReport> {
  if (input.closes.length === 0) return report
  let into: string
  try {
    into = defaultBranch(ctx)
  } catch (error) {
    const all = input.closes.map((issue) => `#${issue}`).join(', ')
    return cleanupStep(
      report,
      'close-issues',
      () => {
        throw error
      },
      `left ${all} open`,
    )
  }
  if (into === report.into) return report
  const by = report.pr === null ? report.branch : `#${report.pr.number} (${report.branch})`
  const comment = `Landed on \`${report.into}\` by ${by}. GitHub closes issues only from PRs into the default branch, so godot-dev merge closed this one.`
  let closed = report
  for (const issue of input.closes)
    closed = await cleanupStep(
      closed,
      'close-issues',
      (r) => closeOne(ctx, issue, comment, r),
      `left #${issue} open`,
    )
  return closed
}
