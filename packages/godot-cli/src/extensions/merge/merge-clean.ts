// Whether the branch's worktree holds only what its HEAD does before merge's checks run there
// (core/held-commit.ts checks it after each), so their verdict is on the commit a landing pushes.

import { ToolError } from '@benfeather-skills/engine-runtime'

import { uncommittedFiles } from '../../core/uncommitted.ts'

/**
 * Refuses when the worktree holds files its HEAD lacks: untracked files git doesn't ignore, and,
 * unless a merge is pending (its changes are the merge's), staged or unstaged changes. Its checks
 * run on the files as they stand, so only then is the tree they pass the commit a landing pushes.
 * @param worktree - The worktree.
 * @param pending - Whether pending.
 */
export function assertCommitted(worktree: string, pending: boolean): void {
  const files = uncommittedFiles(worktree, pending)
  if (files.length > 0)
    throw new ToolError(
      'UNCOMMITTED_CHANGES',
      `${worktree} has uncommitted changes or untracked files (${files.join(', ')}), which its gate, tests and scenarios would check but a landing wouldn't push; nothing merged. Commit them, or delete them (git-ignore what a tool writes), then run merge check again.`,
      { root: worktree, files },
    )
}
