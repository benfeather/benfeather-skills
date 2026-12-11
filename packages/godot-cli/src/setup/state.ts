import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { git, ToolError, type Workspace } from '@benfeather-skills/engine-runtime'

/**
 * Whether the project keeps files in Git LFS: its .gitattributes names the lfs filter. Never for a
 * project in a subfolder of its repository, whose LFS godot-cli doesn't handle yet.
 * @param ws - The checkout.
 * @returns Whether the project keeps files in Git LFS.
 */
export function usesLfs(ws: Workspace): boolean {
  const attributes = join(ws.root, '.gitattributes')
  return (
    ws.gitRoot === ws.root &&
    (existsSync(attributes) ? readFileSync(attributes, 'utf8') : '').includes('filter=lfs')
  )
}

const pointerHeader = 'version https://git-lfs.github.com/spec/v1\n'
/** The LFS spec keeps a pointer under 1024 bytes, so only files that small are read. */
const pointerLimit = 1024

/**
 * Whether a file's bytes (or its first bytes) are a Git LFS pointer, not the content it stands for.
 * @param bytes - The bytes.
 * @returns Whether a file's bytes.
 */
function isLfsPointer(bytes: Buffer): boolean {
  return (
    bytes.length >= pointerHeader.length &&
    bytes.length < pointerLimit &&
    bytes.subarray(0, pointerHeader.length).toString() === pointerHeader
  )
}

/**
 * Whether the file at path is an LFS pointer, by its first line; header is the read buffer.
 * @param path - The path.
 * @param header - The header.
 * @returns Whether the file at path is an LFS pointer, by its first line.
 */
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
 * @param ws - The checkout.
 * @returns The tracked files that still hold LFS pointers.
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
 * Refuses, with SETUP_REQUIRED naming godot-cli setup, a Godot run on a checkout setup hasn't
 * readied: LFS files still pointers (importing one rewrites its tracked .import file to
 * valid=false, and Godot then skips that asset on every later import), or no import cache (.godot/)
 * unless this run is the import that makes one.
 * @param ws - The checkout.
 * @param options - Its options.
 * @param options.importing - The importing.
 */
export function requireSetup(ws: Workspace, { importing = false } = {}): void {
  const pointers = lfsPointers(ws)
  if (pointers.length > 0)
    throw new ToolError(
      'SETUP_REQUIRED',
      `${pointers.length} LFS files are still pointers (${pointers.slice(0, shownPointers).join(', ')}${pointers.length > shownPointers ? ', ...' : ''}), so Godot would import them as broken assets: run godot-cli setup, which pulls them, then retry.`,
      { count: pointers.length, pointers: pointers.slice(0, 20) },
    )
  if (!importing && !existsSync(join(ws.root, '.godot')))
    throw new ToolError(
      'SETUP_REQUIRED',
      'The checkout has no import cache (.godot/), so setup never ran here: run godot-cli setup, then retry.',
    )
}
