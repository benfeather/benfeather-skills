// Where a folder sits in git: the checkout that tracks it, the repository's shared git directory,
// and the folder's copy in the repository's main checkout.

import { realpathSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

import { cleanEnv } from './git.ts'
import type { Workspace } from './workspace.ts'

/**
 * Git's trimmed output for `args` in `cwd`, or null when it fails.
 * @param cwd - The folder git runs in.
 * @param args - Git's arguments.
 * @returns The output, or null.
 */
function gitIn(cwd: string, args: readonly string[]): string | null {
  const proc = Bun.spawnSync(['git', ...args], {
    cwd,
    env: cleanEnv(),
    stdout: 'pipe',
    stderr: 'pipe',
  })
  return proc.exitCode === 0 ? proc.stdout.toString().trim() : null
}

/**
 * The git facts of the folder at `root` (a real path): the checkout that tracks it, which is the
 * folder itself or one holding it, and the folder's copy in the main checkout. A folder git doesn't
 * track (no repository, or one that ignores it) has no git root and is its own main copy.
 * @param root - The folder's real path.
 * @returns Its git root, common directory, main copy and whether it is in a worktree.
 */
export function gitPlace(
  root: string,
): Pick<Workspace, 'gitRoot' | 'commonDir' | 'mainRoot' | 'isWorktree'> {
  const top = gitIn(root, ['rev-parse', '--show-toplevel'])
  // check-ignore exits 0 only when git ignores the path.
  if (top === null || top === '' || gitIn(root, ['check-ignore', '-q', '.']) !== null)
    return { gitRoot: null, commonDir: join(root, '.git'), mainRoot: root, isWorktree: false }
  const gitRoot = realpathSync(top)
  const common = gitIn(root, ['rev-parse', '--path-format=absolute', '--git-common-dir']) ?? ''
  const main = gitIn(root, ['worktree', 'list', '--porcelain'])?.split('\n')[0] ?? ''
  const mainCheckout = realpathSync(main.slice('worktree '.length) || gitRoot)
  return {
    gitRoot,
    commonDir: realpathSync(resolve(root, common || '.git')),
    mainRoot: join(mainCheckout, relative(gitRoot, root)),
    isWorktree: mainCheckout !== gitRoot,
  }
}
