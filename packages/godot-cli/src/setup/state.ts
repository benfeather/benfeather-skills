import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

import { git, ToolError, type Workspace } from 'dev-runtime'

/** The folders from the repository's root down to the project's, each of which may hold rules. */
function foldersDownTo(gitRoot: string, root: string): string[] {
  const folders = [gitRoot]
  for (const step of relative(gitRoot, root).split(sep))
    if (step !== '') folders.push(join(folders.at(-1) ?? gitRoot, step))
  return folders
}

/** Whether the folder's .gitattributes names the lfs filter. */
function namesLfs(folder: string): boolean {
  const attributes = join(folder, '.gitattributes')
  return existsSync(attributes) && readFileSync(attributes, 'utf8').includes('filter=lfs')
}

/**
 * Whether the project keeps files in Git LFS. Git says which of its tracked files have the lfs
 * filter, by every attribute file that reaches them: one in any folder from the repository's root
 * down to the file's own, and the repository's info/attributes. A project whose rules reach no file
 * yet uses LFS too, by a .gitattributes from the repository's root down to its own.
 */
export function usesLfs(ws: Workspace): boolean {
  if (ws.gitRoot === null) return false
  if (git(ws.root, ['ls-files', '-z', ':(attr:filter=lfs)']) !== '') return true
  return foldersDownTo(ws.gitRoot, ws.root).some((folder) => namesLfs(folder))
}

const pointerHeader = 'version https://git-lfs.github.com/spec/v1\n'
/** The LFS spec keeps a pointer under 1024 bytes, so only files that small are read. */
const pointerLimit = 1024

/** Whether a file's bytes (or its first bytes) are a Git LFS pointer, not the content it stands for. */
export function isLfsPointer(bytes: Buffer): boolean {
  return (
    bytes.length >= pointerHeader.length &&
    bytes.length < pointerLimit &&
    bytes.subarray(0, pointerHeader.length).toString() === pointerHeader
  )
}

/** Whether the file at path is an LFS pointer, by its first line; header is the read buffer. */
function isPointer(path: string, header: Buffer): boolean {
  const stats = statSync(path, { throwIfNoEntry: false })
  if (
    stats === undefined ||
    !stats.isFile() ||
    stats.size >= pointerLimit ||
    stats.size < header.length
  )
    return false
  const fd = openSync(path, 'r')
  try {
    readSync(fd, header, 0, header.length, 0)
  } finally {
    closeSync(fd)
  }
  return isLfsPointer(header)
}

/**
 * The tracked files that still hold LFS pointers, as a checkout made under GIT_LFS_SKIP_SMUDGE does
 * before git lfs pull: a read of each small file's first line, about 10 ms for 4,500 files.
 */
export function lfsPointers(ws: Workspace): string[] {
  if (!usesLfs(ws)) return []
  const header = Buffer.alloc(pointerHeader.length)
  return git(ws.root, ['ls-files', '-z'])
    .split('\0')
    .filter((path) => path !== '' && isPointer(join(ws.root, path), header))
}

const shownPointers = 3

/**
 * Refuses, with SETUP_REQUIRED naming godot-dev setup, a Godot run on a checkout setup hasn't
 * readied: LFS files still pointers (importing one rewrites its tracked .import file to
 * valid=false, and Godot then skips that asset on every later import), or no import cache (.godot/)
 * unless this run is the import that makes one.
 */
export function requireSetup(ws: Workspace, { importing = false } = {}): void {
  const pointers = lfsPointers(ws)
  if (pointers.length > 0)
    throw new ToolError(
      'SETUP_REQUIRED',
      `${pointers.length} LFS files are still pointers (${pointers.slice(0, shownPointers).join(', ')}${pointers.length > shownPointers ? ', ...' : ''}), so Godot would import them as broken assets: run godot-dev setup, which pulls them, then retry.`,
      { count: pointers.length, pointers: pointers.slice(0, 20) },
    )
  if (!importing && !existsSync(join(ws.root, '.godot')))
    throw new ToolError(
      'SETUP_REQUIRED',
      'The checkout has no import cache (.godot/), so setup never ran here: run godot-dev setup, then retry.',
    )
}
