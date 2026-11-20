// The godot-dev checkout: finding it from a directory (a Godot project or a git checkout), and the
// paths in it an operation may read and write.

import { existsSync, realpathSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

import { git, ToolError, type Workspace } from 'dev-runtime'

/** The path git gives `name` in the checkout's git directory (a worktree's own, or the shared one). */
export const gitPath = (root: string, name: string): string =>
  resolve(root, git(root, ['rev-parse', '--git-path', name]))

/** The roots of the repository's checkouts, as git lists them from `root`: the main checkout first. */
export function checkoutPaths(root: string): string[] {
  return git(root, ['worktree', 'list', '--porcelain'])
    .split('\n')
    .filter((line) => line.startsWith('worktree '))
    .map((line) => line.slice('worktree '.length))
}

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
  const mainRoot = hasGit ? checkoutPaths(root)[0] : root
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

/** A folder a path may lie under, as the refusal names it. */
type Root = Readonly<{ path: string; name: string }>

const under = (folder: string, path: string) => path === folder || path.startsWith(folder + sep)

/** The path with its nearest existing ancestor's symlinks resolved, for a file not yet written. */
function realTarget(full: string): string {
  let ancestor = full
  while (!existsSync(ancestor) && ancestor !== dirname(ancestor)) ancestor = dirname(ancestor)
  return join(realpathSync(ancestor), relative(ancestor, full))
}

/**
 * The other checkouts a worktree's paths may lie in: git's main checkout and each checkout of the
 * repository holding this one, as a coordinator's worktree holds the worktrees of its workers.
 */
function otherCheckouts(ws: Workspace): readonly Root[] {
  if (!ws.isWorktree) return []
  const listed = ws.hasGit
    ? checkoutPaths(ws.root)
        .filter((path) => existsSync(path))
        .map((path) => realpathSync(path))
    : []
  const holding = listed.filter((path) => path !== ws.root && under(path, ws.root))
  return [
    { path: ws.mainRoot, name: 'the main checkout' },
    ...holding
      .filter((path) => path !== ws.mainRoot)
      .map((path) => ({ path, name: 'the checkout holding this one' })),
  ]
}

/** The folders a path may lie in to be read (`.tmp` false) or written (`.tmp` true). */
function checkoutRoots(ws: Workspace, tmp: boolean): readonly Root[] {
  const others = otherCheckouts(ws).map((root) =>
    tmp ? { path: join(root.path, '.tmp'), name: `${root.name}'s .tmp` } : root,
  )
  return [{ path: ws.root, name: 'this checkout' }, ...others]
}

const named = (roots: readonly Root[]) =>
  roots.map((root) => `${root.name} (${root.path})`).join(', ')

/** The full path if it lies, symlinks resolved, under one of the roots; else a refusal naming them. */
function rooted(path: string, full: string, roots: readonly Root[]): string {
  const real = realTarget(full)
  if (roots.some((root) => under(realTarget(root.path), real))) return full
  const link = real === full ? '' : ` (through a symlink, it is ${real})`
  throw new ToolError('PATH_OUTSIDE_WORKSPACE', `Path is outside ${named(roots)}: ${path}${link}`)
}

/**
 * An existing path to read: one anywhere in this checkout or, from a worktree, in the main checkout
 * or a checkout holding this one, where a coordinator keeps its assets and scratch. A relative path
 * is this checkout's; a .tmp one missing here is looked for in the others' .tmp, where a
 * coordinator or another agent leaves its scratch.
 *
 * @throws PATH_OUTSIDE_WORKSPACE naming the allowed roots, or FILE_NOT_FOUND.
 */
export function readablePath(ws: Workspace, path: string): string {
  const name = path.replace(/^res:\/\//u, '')
  const roots = checkoutRoots(ws, false)
  const here = resolve(ws.root, name)
  const shared = isAbsolute(name) ? [] : roots.slice(1).map((root) => resolve(root.path, name))
  const scratch = under(join(ws.root, '.tmp'), here)
  const full = existsSync(here) || !scratch ? here : (shared.find((s) => existsSync(s)) ?? here)
  rooted(path, full, roots)
  if (!existsSync(full))
    throw new ToolError(
      'FILE_NOT_FOUND',
      `No file ${path}${scratch && shared.length > 0 ? ", here or in another checkout's .tmp" : ''}`,
    )
  return full
}

/**
 * A path to write: one in this checkout or, from a worktree, under the .tmp of the main checkout or
 * a checkout holding this one, where a coordinator's brief asks for sheets and shots. Elsewhere in
 * those checkouts is theirs to change, so it is readable but not writable. A relative path is this
 * checkout's.
 *
 * @throws PATH_OUTSIDE_WORKSPACE naming the allowed roots.
 */
export function writablePath(ws: Workspace, path: string): string {
  const name = path.replace(/^res:\/\//u, '')
  return rooted(path, resolve(ws.root, name), checkoutRoots(ws, true))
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
