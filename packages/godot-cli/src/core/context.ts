// The godot-dev checkout: finding it from a directory (a Godot project or a git checkout), and the
// paths in it an operation may read and write.

import { existsSync, realpathSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'

import { git, ToolError, type Workspace } from 'dev-runtime'

/** The path git gives `name` in the checkout's git directory (a worktree's own, or the shared one). */
export const gitPath = (root: string, name: string): string =>
  resolve(root, git(root, ['rev-parse', '--git-path', name]))

export function workspace(cwd = process.cwd()): Workspace {
  let project = resolve(cwd)
  while (
    !existsSync(join(project, 'project.godot')) &&
    !existsSync(join(project, '.git')) &&
    project !== dirname(project)
  )
    project = dirname(project)
  let gitRoot: string | undefined
  try {
    gitRoot = realpathSync(git(cwd, ['rev-parse', '--show-toplevel']))
  } catch {
    /* Git is optional for a Godot project. */
  }
  const root = existsSync(join(project, 'project.godot')) ? realpathSync(project) : gitRoot
  if (root === undefined || root === '')
    throw new ToolError(
      'WORKSPACE_NOT_FOUND',
      'Run inside a Godot project or Git checkout, or select one with --project PATH.',
    )
  const hasGit = gitRoot === root
  const commonDir = hasGit
    ? realpathSync(resolve(root, git(root, ['rev-parse', '--git-common-dir'])))
    : join(root, '.git')
  const mainRoot = hasGit
    ? git(root, ['worktree', 'list', '--porcelain']).split('\n')[0]?.slice('worktree '.length)
    : root
  if (mainRoot === undefined || mainRoot === '')
    throw new ToolError('WORKSPACE_NOT_FOUND', 'Git did not identify the main checkout.')
  return {
    root,
    commonDir,
    mainRoot: realpathSync(mainRoot),
    isWorktree: root !== realpathSync(mainRoot),
    state: join(root, '.tmp', 'godot-dev'),
    hasGit,
  }
}

// Validate both lexical containment and the nearest real ancestor, including new output files.
export function localPath(ws: Workspace, path: string, mustExist = false): string {
  const full = resolve(ws.root, path.replace(/^res:\/\//u, ''))
  const inside = (candidate: string) => candidate === ws.root || candidate.startsWith(ws.root + sep)
  if (!inside(full))
    throw new ToolError(
      'PATH_OUTSIDE_WORKSPACE',
      isAbsolute(path)
        ? `Path is outside this checkout: ${path}`
        : `Path is outside this checkout: ${path} (a relative path is taken from the checkout's root, ${ws.root}, not the shell's directory)`,
    )
  let ancestor = full
  while (!existsSync(ancestor) && ancestor !== dirname(ancestor)) ancestor = dirname(ancestor)
  if (!inside(realpathSync(ancestor)))
    throw new ToolError(
      'PATH_OUTSIDE_WORKSPACE',
      `Path follows a symlink outside this checkout: ${path}`,
    )
  if (mustExist && !existsSync(full)) throw new ToolError('FILE_NOT_FOUND', `No file ${path}`)
  return full
}

/**
 * An existing path to read: one in the checkout, or, from a worktree, one under the main checkout's
 * .tmp, where a coordinator or another agent leaves its scratch. A relative path is looked for in
 * the checkout first, then in the main checkout; an absolute one must lie in either. Write with
 * localPath, which keeps to the checkout.
 */
export function readablePath(ws: Workspace, path: string): string {
  const scratch = join(ws.mainRoot, '.tmp')
  const name = path.replace(/^res:\/\//u, '')
  const full = resolve(ws.root, name)
  const inside = full === ws.root || full.startsWith(ws.root + sep)
  // A relative path missing from a worktree may be the coordinator's, in the main checkout.
  if (inside && (existsSync(full) || isAbsolute(name) || !ws.isWorktree))
    return localPath(ws, path, true)
  const shared = isAbsolute(name) ? full : resolve(ws.mainRoot, name)
  if (!shared.startsWith(scratch + sep))
    throw new ToolError(
      'PATH_OUTSIDE_WORKSPACE',
      `Path is outside this checkout and the main checkout's .tmp: ${path}`,
    )
  if (!existsSync(shared))
    throw new ToolError(
      'FILE_NOT_FOUND',
      `No file ${path}${isAbsolute(name) ? '' : ", here or in the main checkout's .tmp"}`,
    )
  if (!realpathSync(shared).startsWith(realpathSync(scratch) + sep))
    throw new ToolError(
      'PATH_OUTSIDE_WORKSPACE',
      `Path follows a symlink outside the main checkout's .tmp: ${path}`,
    )
  return shared
}

/**
 * A path to write: one in the checkout, or, from a worktree, an absolute one under the main
 * checkout's .tmp, where a coordinator's brief asks for sheets and shots. A relative path is the
 * checkout's.
 */
export function writablePath(ws: Workspace, path: string): string {
  const scratch = join(ws.mainRoot, '.tmp')
  const full = resolve(path)
  if (!ws.isWorktree || !isAbsolute(path) || !full.startsWith(scratch + sep))
    return localPath(ws, path)
  let ancestor = full
  while (!existsSync(ancestor) && ancestor !== dirname(ancestor)) ancestor = dirname(ancestor)
  if (!`${realpathSync(ancestor)}${sep}`.startsWith(realpathSync(ws.mainRoot) + sep))
    throw new ToolError(
      'PATH_OUTSIDE_WORKSPACE',
      `Path follows a symlink outside the main checkout: ${path}`,
    )
  return full
}

/**
 * Where HEAD left `ref`: their merge base, so a branch moved on since, such as master, adds none of
 * its own commits' files; a bad ref fails.
 */
export function baseOf(ws: Workspace, ref: string): string {
  try {
    git(ws.root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])
  } catch {
    throw new ToolError('INVALID_ARGUMENT', `${ref} names no commit.`)
  }
  try {
    return git(ws.root, ['merge-base', ref, 'HEAD'])
  } catch {
    // Unrelated histories: diff from ref itself.
    return ref
  }
}

export function firstParty(path: string): boolean {
  return !/^(addons\/|\.agents\/|\.claude\/skills\/)/u.test(path)
}

/** Touched before each editor-bridge call, so the Bash hook can tell the editor wrote a change. */
export function editorWriteStamp(ws: Workspace): string {
  return join(ws.state, 'hooks', 'editor-write')
}

/**
 * The checkout a call names, when it is another checkout of this repository (a worktree a session
 * started in the main checkout works in), or null for this server's own.
 */
export function routedCheckout(ws: Workspace, checkout?: string): Workspace | null {
  if (checkout === undefined || checkout === '') return null
  const path = resolve(ws.root, checkout)
  const target = existsSync(path) ? workspace(path) : null
  if (target === null || !target.hasGit || target.commonDir !== ws.commonDir)
    throw new ToolError(
      'CHECKOUT_NOT_FOUND',
      `${checkout} is not a checkout of this repository; give the root of one of its worktrees (git worktree list).`,
    )
  return target.root === ws.root ? null : target
}
