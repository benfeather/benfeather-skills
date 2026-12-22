// A private Wayland display's runtime folder (its XDG_RUNTIME_DIR) holds the compositor's socket.
// Nothing else is meant to land there, but a session bus started in one runs the document portal,
// which mounts the user's shared files, writable, at doc/: a plain recursive delete follows that
// mount and deletes them (#435). So removal unmounts first and never crosses a mount.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * A new, empty runtime folder that only its owner may enter (mkdtemp makes it 0700).
 * @returns A new, empty runtime folder that only its owner may enter.
 */
export function makeRuntimeFolder(): string {
  return realpathSync(mkdtempSync(join(tmpdir(), 'godot-cli-wayland-')))
}

/**
 * A mountinfo path field with its octal escapes (\040 for a space) decoded.
 * @param field - The field.
 * @returns A mountinfo path field with its octal escapes.
 */
function unescapeMountPath(field: string): string {
  return field.replaceAll(/\\([0-7]{3})/gu, (_, octal: string) =>
    String.fromCodePoint(Number.parseInt(octal, 8)),
  )
}

/**
 * The mount points strictly under `folder`, deepest first, so each unmounts before its parent.
 *
 * @param folder - The folder.
 * @param mountinfo - A mount table in /proc/self/mountinfo's format, whose fifth field is the point
 * @returns The mount points strictly under `folder`, deepest first, so each unmounts before its
 *   parent.
 */
export function mountsUnder(folder: string, mountinfo: string): string[] {
  const prefix = `${folder.replace(/\/+$/u, '')}/`
  return mountinfo
    .split('\n')
    .map((line) => line.split(' ')[4])
    .filter((field): field is string => field !== undefined)
    .map((field) => unescapeMountPath(field))
    .filter((point) => point.startsWith(prefix))
    .toSorted((a, b) => b.length - a.length)
}

/**
 * The process's own mount table, empty where it can't be read: nothing is unmounted then, and
 * removal still crosses no mount.
 * @param path - Where it is.
 * @returns The table.
 */
export function readMountTable(path = '/proc/self/mountinfo'): string {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return ''
  }
}

/**
 * Unmounts a FUSE mount the user made, as the document portal's is, with whichever fusermount is
 * installed.
 * @param point - The point.
 */
function unmount(point: string): void {
  for (const program of ['fusermount3', 'fusermount']) {
    const result = spawnSync(program, ['-u', point], { stdio: 'ignore' })
    if (result.error === undefined) return
  }
}

/**
 * Removes a runtime folder without reaching through a mount: unmounts each mount under it, then
 * deletes it with `rm -rf --one-file-system`, which skips whatever is still mounted there, so a
 * mount that would not come off keeps its files and the folder stays behind.
 *
 * @param folder - The folder.
 * @param mountinfo - The mount table to read; the process's own unless given
 */
export function removeRuntimeFolder(folder: string, mountinfo = readMountTable()): void {
  for (const point of mountsUnder(folder, mountinfo)) unmount(point)
  spawnSync('rm', ['-rf', '--one-file-system', folder], { stdio: 'ignore' })
}
