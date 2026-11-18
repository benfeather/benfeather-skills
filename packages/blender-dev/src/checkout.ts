// The checkout a Blender run belongs to: the git checkout around the current directory, whose
// repository's slot pool godot-dev's runs there share. Outside any checkout, runs share a loose
// workspace in the user's cache, so a job never hashes a home folder's files.

import { mkdirSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

import { git, type Workspace } from 'dev-runtime'

/** The folder of a checkout's blender-dev state: its jobs and run logs. */
const stateOf = (root: string) => join(root, '.tmp', 'blender-dev')

/** The workspace of runs started outside any git checkout. */
function looseWorkspace(): Workspace {
  const cache = process.env['XDG_CACHE_HOME'] ?? join(homedir(), '.cache')
  const root = join(cache, 'blender-dev', 'loose')
  mkdirSync(root, { recursive: true })
  return {
    root,
    commonDir: join(root, '.git'),
    mainRoot: root,
    isWorktree: false,
    state: stateOf(root),
    hasGit: false,
  }
}

/**
 * The checkout `cwd` is in: its root, the main checkout its worktrees share (which keys the slot
 * pool), and its state in `.tmp/blender-dev`; the loose workspace outside git.
 */
export function checkout(cwd = process.cwd()): Workspace {
  let root: string
  try {
    root = realpathSync(git(cwd, ['rev-parse', '--show-toplevel']))
  } catch {
    return looseWorkspace()
  }
  const commonDir = realpathSync(resolve(root, git(root, ['rev-parse', '--git-common-dir'])))
  const listed = git(root, ['worktree', 'list', '--porcelain']).split('\n')[0] ?? ''
  const mainRoot = realpathSync(listed.slice('worktree '.length) || root)
  return {
    root,
    commonDir,
    mainRoot,
    isWorktree: root !== mainRoot,
    state: stateOf(root),
    hasGit: true,
  }
}
