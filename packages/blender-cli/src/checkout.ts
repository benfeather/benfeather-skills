// The checkout a Blender run belongs to: the git checkout around the current directory, whose
// repository's slot pool godot-cli's runs there share. Outside any checkout, runs share a loose
// workspace in the user's cache, so a job never hashes a home folder's files.

import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { gitCheckout, ownEnv, type Workspace } from '@benfeather-skills/engine-runtime'

/**
 * The folder of a checkout's blender-cli state: its jobs and run logs.
 * @param root - The checkout's root.
 * @returns The state folder.
 */
const stateOf = (root: string) => join(root, '.tmp', 'blender-cli')

/**
 * The workspace of runs started outside any git checkout.
 * @returns The loose workspace, in the user's cache.
 */
function looseWorkspace(): Workspace {
  const cache = ownEnv()['XDG_CACHE_HOME'] ?? join(homedir(), '.cache')
  const root = join(cache, 'blender-cli', 'loose')
  mkdirSync(root, { recursive: true })
  return {
    root,
    gitRoot: null,
    commonDir: join(root, '.git'),
    mainRoot: root,
    isWorktree: false,
    state: stateOf(root),
  }
}

/**
 * The checkout `cwd` is in: its root, the main checkout its worktrees share (which keys the slot
 * pool), and its state in `.tmp/blender-cli`; the loose workspace outside git.
 * @param cwd - The folder a run starts in.
 * @returns The run's workspace.
 */
export function checkout(cwd = process.cwd()): Workspace {
  const found = gitCheckout(cwd)
  if (found === undefined) return looseWorkspace()
  const { gitRoot: root, commonDir, mainCheckout: mainRoot } = found
  const isWorktree = mainRoot !== root
  return { root, gitRoot: root, commonDir, mainRoot, isWorktree, state: stateOf(root) }
}
