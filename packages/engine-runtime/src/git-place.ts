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

/** A git checkout, and the repository it belongs to. */
export interface GitCheckout {
  /** The checkout's root. */
  readonly gitRoot: string
  /** The git directory the repository's checkouts share. */
  readonly commonDir: string
  /** The repository's main checkout, which is this one unless it is a worktree. */
  readonly mainCheckout: string
}

/**
 * The git checkout `cwd` is in, in one git call where its git directory is a `.git` folder: every
 * command of both tools asks this before anything else.
 * @param cwd - The folder.
 * @returns The checkout, every path real; undefined outside git.
 */
export function gitCheckout(cwd: string): GitCheckout | undefined {
  const asked = ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir']
  const [top, common] = gitIn(cwd, asked)?.split('\n') ?? []
  if (top === undefined || common === undefined) return undefined
  const gitRoot = realpathSync(top)
  return {
    gitRoot,
    commonDir: realpathSync(common),
    mainCheckout: realpathSync(mainCheckoutOf(cwd, common) || gitRoot),
  }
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
  const checkout = gitCheckout(root)
  // A checkout's own root is never ignored; check-ignore exits 0 only when git ignores the path.
  const tracks =
    checkout !== undefined &&
    (checkout.gitRoot === root || gitIn(root, ['check-ignore', '-q', '.']) === null)
  if (!tracks)
    return { gitRoot: null, commonDir: join(root, '.git'), mainRoot: root, isWorktree: false }
  const { gitRoot, commonDir, mainCheckout } = checkout
  return {
    gitRoot,
    commonDir,
    mainRoot: join(mainCheckout, relative(gitRoot, root)),
    isWorktree: mainCheckout !== gitRoot,
  }
}
