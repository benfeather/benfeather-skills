// The target's tip on the remote, read again just before gh pr merge: the PR lands only on the tip
// its checks ran against.
import { git, ToolError } from 'dev-runtime'

import { present } from '../../core/narrow.ts'
import type { MergeReport } from './merge-target.ts'

/**
 * Refuses the merge when the remote's copy of the target has moved, or is gone, since the checks
 * ran against its tip (the update's target), leaving the PR open. A rerun merges the new tip in and
 * checks it, reusing the passes of trees that didn't change.
 *
 * @throws ToolError TARGET_MOVED (retryable), nothing merged.
 */
export function assertTargetUnmoved(root: string, report: MergeReport): void {
  const { target } = present(report.update, "the branch's update")
  const ref = `refs/heads/${report.into}`
  const listed = git(root, ['ls-remote', report.remote, ref])
  const tip = listed === '' ? null : (listed.split(/\s/u)[0] ?? null)
  if (tip === target) return
  const pr = present(report.pr, 'the pull request').number
  const moved =
    tip === null
      ? `${report.remote} has no ${report.into} any more`
      : `${report.into} on ${report.remote} moved to ${tip}`
  throw new ToolError(
    'TARGET_MOVED',
    `${moved} since ${report.branch}'s checks ran against ${target}, so its PR #${pr} would land a merge no check passed; not merged, the PR left open. Run merge ${report.branch} again: it merges in the target's new tip and checks it, reusing passes on unchanged trees.`,
    { state: 'target-moved', pr, checked: target, tip },
    { retryable: true },
  )
}
