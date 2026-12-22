// Where a folder sits in git: the checkout that tracks it, the repository's shared git directory,
// and the folder's copy in the repository's main checkout.

import { realpathSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'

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
 * The repository's main checkout, from the git directory its checkouts share. Git names it by that
 * directory's parent when it is a `.git` folder; any other place (a submodule's) is git's to say.
 * @param root - A folder of the repository.
 * @param commonDir - The git directory its checkouts share.
 * @returns The main checkout's path, or an empty string where git names none.
 */
function mainCheckoutOf(root: string, commonDir: string): string {
  if (basename(commonDir) === '.git') return dirname(commonDir)
  const [main = ''] = gitIn(root, ['worktree', 'list', '--porcelain'])?.split('\n') ?? []
  return main.slice('worktree '.length)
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
  // One git call answers both: every command of both tools makes it before anything else.
  const asked = ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir']
  const [top = '', common = ''] = gitIn(root, asked)?.split('\n') ?? []
  const untracked = { gitRoot: null, commonDir: join(root, '.git'), mainRoot: root }
  if (top === '') return { ...untracked, isWorktree: false }
  const gitRoot = realpathSync(top)
  // A checkout's own root is never ignored; check-ignore exits 0 only when git ignores the path.
  if (gitRoot !== root && gitIn(root, ['check-ignore', '-q', '.']) !== null)
    return { ...untracked, isWorktree: false }
  const mainCheckout = realpathSync(mainCheckoutOf(root, common) || gitRoot)
  return {
    gitRoot,
    commonDir: realpathSync(common),
    mainRoot: join(mainCheckout, relative(gitRoot, root)),
    isWorktree: mainCheckout !== gitRoot,
  }
}
