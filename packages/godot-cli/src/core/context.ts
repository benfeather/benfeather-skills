// The godot-cli checkout: finding it from a directory (a Godot project or a git checkout), and the
// paths in it an operation may read (src/output decides those it may write).

import { existsSync, realpathSync, statSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

import { files, git, gitPlace, ToolError, type Workspace } from '@benfeather-skills/engine-runtime'

/**
 * The path git gives `name` in the checkout's git directory (a worktree's own, or the shared one).
 * @param root - The root folder.
 * @param name - The name.
 * @returns The path git gives `name` in the checkout's git directory.
 */
export const gitPath = (root: string, name: string): string =>
  resolve(root, git(root, ['rev-parse', '--git-path', name]))

/**
 * The folder godot-cli keeps a checkout's jobs, logs and locks in.
 * @param root - The root folder.
 * @returns The folder godot-cli keeps a checkout's jobs, logs and locks in.
 */
export const stateFolder = (root: string): string => join(root, '.tmp', 'godot-cli')

/**
 * The roots of the repository's checkouts, as git lists them from `root`: the main checkout first.
 * @param root - The root folder.
 * @returns The roots of the repository's checkouts, as git lists them from `root`.
 */
export function checkoutPaths(root: string): string[] {
  return git(root, ['worktree', 'list', '--porcelain'])
    .split('\n')
    .filter((line) => line.startsWith('worktree '))
    .map((line) => line.slice('worktree '.length))
}

/**
 * The root of the git checkout `cwd` is in; none outside git, which a Godot project can do without.
 * @param cwd - The folder.
 * @returns The checkout's root.
 */
function gitTop(cwd: string): string | undefined {
  try {
    return realpathSync(git(cwd, ['rev-parse', '--show-toplevel']))
  } catch {
    return undefined
  }
}

/**
 * The checkout `cwd` is in: the nearest folder up from it holding project.godot, else the git
 * checkout's root, with its git facts; a project may lie in a subfolder of its repository.
 *
 * @param cwd - The folder it runs in.
 * @returns The checkout `cwd` is in; undefined outside both.
 */
export function findWorkspace(cwd = process.cwd()): Workspace | undefined {
  let project = resolve(cwd)
  while (
    !existsSync(join(project, 'project.godot')) &&
    !existsSync(join(project, '.git')) &&
    project !== dirname(project)
  )
    project = dirname(project)
  const root = existsSync(join(project, 'project.godot')) ? realpathSync(project) : gitTop(cwd)
  if (root === undefined || root === '') return undefined
  return { root, ...gitPlace(root), state: stateFolder(root) }
}

/**
 * The checkout `cwd` is in, as findWorkspace finds it, for work that needs one.
 *
 * @param cwd - The folder it runs in.
 * @returns The checkout `cwd` is in.
 * @throws ToolError WORKSPACE_NOT_FOUND outside a project and a git checkout.
 */
export function workspace(cwd = process.cwd()): Workspace {
  const found = findWorkspace(cwd)
  if (found === undefined)
    throw new ToolError(
      'WORKSPACE_NOT_FOUND',
      'Run inside a Godot project or Git checkout, or select one with --project PATH.',
    )
  return found
}

/**
 * The PROJECT_IN_SUBFOLDER refusal of `what` for a project in a subfolder of its repository, which
 * godot-cli doesn't support yet; undefined for a project at its repository's root or outside git.
 *
 * @param ws - The checkout.
 * @param what - The operation or step refused, as the message names it.
 * @param instead - What to do instead, appended to the message.
 * @returns The PROJECT_IN_SUBFOLDER refusal of `what` for a project in a subfolder of its
 *   repository.
 */
export function subfolderRefusal(ws: Workspace, what: string, instead = ''): ToolError | undefined {
  if (ws.gitRoot === null || ws.gitRoot === ws.root) return undefined
  // The subfolder every checkout holds the project in.
  const projectFolder = relative(ws.gitRoot, ws.root)
  return new ToolError(
    'PROJECT_IN_SUBFOLDER',
    `${what} needs the project at its repository's root, and this one lies in ${projectFolder}/ of ${ws.gitRoot}: godot-cli does not support a project in a subfolder of its repository; run plain godot there.${instead === '' ? '' : ` ${instead}`}`,
    { gitRoot: ws.gitRoot, projectFolder },
  )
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
 * The checkout-relative files a named path stands for: the file, or every file under a folder.
 * @param ws - The checkout.
 * @param path - The path.
 * @returns The checkout-relative files a named path stands for.
 */
export function namedFiles(ws: Workspace, path: string): string[] {
  const full = localPath(ws, path, true)
  const local = relative(ws.root, full)
  if (!statSync(full).isDirectory()) return [local]
  return files(ws, local === '' ? [] : [`${local}/`])
}

/** A folder a path may lie under, as a refusal names it. */
export type Root = Readonly<{ path: string; name: string }>

const under = (folder: string, path: string) => path === folder || path.startsWith(folder + sep)

/**
 * The path with its nearest existing ancestor's symlinks resolved, for a file not yet written.
 * @param full - The full path.
 * @returns The path with its nearest existing ancestor's symlinks resolved, for a file not yet
 *   written.
 */
function realTarget(full: string): string {
  let ancestor = full
  while (!existsSync(ancestor) && ancestor !== dirname(ancestor)) ancestor = dirname(ancestor)
  return join(realpathSync(ancestor), relative(ancestor, full))
}

/**
 * This checkout and, from a worktree, the others its paths may lie in: git's main checkout and each
 * checkout of the repository holding this one, as a coordinator's worktree holds the worktrees of
 * its workers. This checkout comes first.
 * @param ws - The checkout.
 * @returns This checkout and, from a worktree, the others its paths may lie in.
 */
export function checkoutRoots(ws: Workspace): readonly [Root, ...Root[]] {
  const here = { path: ws.root, name: 'this checkout' }
  const gitRoot = ws.gitRoot
  if (!ws.isWorktree || gitRoot === null) return [here]
  // Checkouts hold the project at the same folder; one holding this checkout holds its copy there.
  const holding = checkoutPaths(ws.root)
    .filter((path) => existsSync(path))
    .map((path) => realpathSync(path))
    .filter((path) => path !== gitRoot && under(path, gitRoot))
    .map((path) => join(path, relative(gitRoot, ws.root)))
  return [
    here,
    { path: ws.mainRoot, name: 'the main checkout' },
    ...holding
      .filter((path) => path !== ws.mainRoot)
      .map((path) => ({ path, name: 'the checkout holding this one' })),
  ]
}

const named = (roots: readonly Root[]) =>
  roots.map((root) => `${root.name} (${root.path})`).join(', ')

/**
 * The full path, when it lies, symlinks resolved, under one of the roots.
 *
 * @param full - The full path.
 * @param roots - The roots.
 * @param said - The path as the refusal names it.
 * @param fix - What the refusal tells the caller to do instead.
 * @returns The full path, when it lies, symlinks resolved, under one of the roots.
 * @throws ToolError PATH_OUTSIDE_WORKSPACE naming the roots, the path and the fix.
 */
export function requireUnder(
  full: string,
  roots: readonly Root[],
  said: Readonly<{ path: string; fix: string }>,
): string {
  const real = realTarget(full)
  if (roots.some((root) => under(realTarget(root.path), real))) return full
  const link = real === full ? '' : ` (through a symlink, it is ${real})`
  throw new ToolError(
    'PATH_OUTSIDE_WORKSPACE',
    `Path is outside ${named(roots)}: ${said.path}${link}; ${said.fix}.`,
  )
}

/**
 * An existing path to read: one anywhere in this checkout or, from a worktree, in the main checkout
 * or a checkout holding this one, where a coordinator keeps its assets and scratch. A relative path
 * is this checkout's; a .tmp one missing here is looked for in the others' .tmp, where a
 * coordinator or another agent leaves its scratch.
 *
 * @param ws - The checkout.
 * @param path - The path.
 * @returns An existing path to read.
 * @throws PATH_OUTSIDE_WORKSPACE naming the allowed roots, or FILE_NOT_FOUND.
 */
export function readablePath(ws: Workspace, path: string): string {
  const name = path.replace(/^res:\/\//u, '')
  const roots = checkoutRoots(ws)
  const here = resolve(ws.root, name)
  const shared = isAbsolute(name) ? [] : roots.slice(1).map((root) => resolve(root.path, name))
  const scratch = under(join(ws.root, '.tmp'), here)
  const full = existsSync(here) || !scratch ? here : (shared.find((s) => existsSync(s)) ?? here)
  requireUnder(full, roots, { path, fix: 'name a file under one of them' })
  if (!existsSync(full))
    throw new ToolError(
      'FILE_NOT_FOUND',
      `No file ${path}${scratch && shared.length > 0 ? ", here or in another checkout's .tmp" : ''}`,
    )
  return full
}

export function firstParty(path: string): boolean {
  return !/^(addons\/|\.agents\/|\.claude\/skills\/)/u.test(path)
}

/**
 * Touched before each editor-bridge call, so the Bash hook can tell the editor wrote a change.
 * @param ws - The checkout.
 * @returns The text.
 */
export function editorWriteStamp(ws: Workspace): string {
  return join(ws.state, 'hooks', 'editor-write')
}
