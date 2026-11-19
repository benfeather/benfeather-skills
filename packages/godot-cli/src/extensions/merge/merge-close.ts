// The issues a PR into an integration branch closes: GitHub acts on a body's Closes #n only when the
// PR's base is the repository's default branch, so merge closes them itself everywhere else.
import { z } from 'zod'

import type { Context } from '../../core/operations.ts'
import { ghOk } from './merge-pr.ts'
import type { MergeInput, MergeReport } from './merge-target.ts'

const repoView = z.object({ defaultBranchRef: z.object({ name: z.string() }) })
const issueView = z.object({ state: z.string() })

const isOpen = (ctx: Context, issue: number): boolean =>
  issueView.parse(JSON.parse(ghOk(ctx, ['issue', 'view', String(issue), '--json', 'state'])))
    .state === 'OPEN'

/**
 * Closes each issue the landed branch closes that is still open, with a comment naming its PR and
 * the branch it landed on, when that branch isn't the default one; GitHub closes them otherwise.
 *
 * @returns The report, its closed field naming the issues this run closed.
 * @throws ToolError GH_FAILED when gh can't read the repository or an issue, or close one.
 */
export function closeIssues(ctx: Context, input: MergeInput, report: MergeReport): MergeReport {
  if (input.closes.length === 0) return report
  const repo = repoView.parse(JSON.parse(ghOk(ctx, ['repo', 'view', '--json', 'defaultBranchRef'])))
  if (repo.defaultBranchRef.name === report.into) return report
  const by = report.pr === null ? report.branch : `#${report.pr.number} (${report.branch})`
  const comment = `Landed on \`${report.into}\` by ${by}. GitHub closes issues only from PRs into the default branch, so godot-dev merge closed this one.`
  const closed = input.closes.filter((issue) => isOpen(ctx, issue))
  for (const issue of closed) ghOk(ctx, ['issue', 'close', String(issue), '--comment', comment])
  return { ...report, closed }
}
