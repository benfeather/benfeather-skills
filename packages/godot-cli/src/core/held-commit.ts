import { git, ToolError } from '@benfeather-skills/engine-runtime'

import { uncommittedFiles } from './uncommitted.ts'

/**
 * Refuses unless the checkout at root holds the commit its checks judge, unchanged, after `step` (a
 * check, or a hook it ran, may commit or write files): only then is their verdict on the commit
 * merge pushes.
 *
 * @param root - The root folder.
 * @param commit - The commit.
 * @param step - The step.
 * @throws ToolError HEAD_MOVED when HEAD is another commit, UNCOMMITTED_CHANGES (details.files)
 *   when it holds staged or unstaged changes or untracked files git doesn't ignore.
 */
export function assertHolds(root: string, commit: string, step: string): void {
  const head = git(root, ['rev-parse', 'HEAD'])
  if (head !== commit)
    throw new ToolError(
      'HEAD_MOVED',
      `${step} moved HEAD in ${root} from ${commit} to ${head}, so its verdict isn't on the commit a landing would push; nothing was pushed. Find what moved it, then run merge check, or land.sh, again.`,
      { worktree: root, commit, head },
    )
  const files = uncommittedFiles(root)
  if (files.length > 0)
    throw new ToolError(
      'UNCOMMITTED_CHANGES',
      `${step} left ${root} with files its commit lacks (${files.join(', ')}), so its verdict may not be on the commit a landing would push; nothing was pushed. Make the check leave the tree as it found it (git-ignore what a tool writes), commit or delete them, then run merge check, or land.sh, again.`,
      { root, files },
    )
}
