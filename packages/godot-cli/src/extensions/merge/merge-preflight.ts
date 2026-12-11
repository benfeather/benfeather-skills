// A merge staged in the branch's worktree, judged before git commit runs its hooks: what merge's
// checks would refuse on its tree is refused first, under its own code, rather than after the
// hooks' gate has run on a tree that can't land.

import { asToolError, git, ToolError } from '@benfeather-skills/engine-runtime'

import { pinnedSources } from '../../engine/pinned-project.ts'
import { assertInputsCommitted } from './merge-inputs.ts'
import type { MergeReport } from './merge-target.ts'

/**
 * A refusal's details as an object, to name the worktree beside them.
 * @param details - The details.
 * @returns A refusal's details as an object, to name the worktree beside them.
 */
const detailsOf = (details: unknown): object =>
  typeof details === 'object' && details !== null ? details : {}

/**
 * Refuses the merge staged in the worktree when merge check's checks would refuse its tree: an
 * input the tree doesn't hold as the worktree does (merge-inputs.ts), or a source a pinned project
 * can't take (engine/pinned-project.ts). The merge stays staged, its hooks not run.
 *
 * @param report - The report.
 * @throws ToolError with the refusal's own code (INPUT_NOT_COMMITTED, IMPORT_FILE_MISSING,
 *   LINK_OUTSIDE_TREE, SUBMODULE_MOVED, SUBMODULE_DIRTY), its details naming the worktree.
 */
export function assertStagedLands(report: MergeReport): void {
  const { worktree } = report
  const tree = git(worktree, ['write-tree'])
  try {
    assertInputsCommitted(worktree, tree)
    pinnedSources(worktree, tree)
  } catch (thrown) {
    const error = asToolError(thrown, false)
    throw new ToolError(
      error.code,
      `${error.message} The merge of ${report.into} into ${report.branch} is still staged in ${worktree}, its commit hooks not run.`,
      { ...detailsOf(error.details), worktree },
      { cause: error, retryable: error.retryable },
    )
  }
}
