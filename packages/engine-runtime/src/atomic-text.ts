// Edited text files replaced whole or not at all, through a scratch file on the same filesystem.

import { randomUUID } from 'node:crypto'
import {
  accessSync,
  closeSync,
  constants,
  fchmodSync,
  fsyncSync,
  mkdirSync,
  openSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, join } from 'node:path'

// Flushes the rename to disk, best effort: the file is already replaced, and some filesystems
// refuse to fsync a folder (EINVAL), which mustn't read as a failed write.
function fsyncFolder(folder: string): void {
  try {
    const descriptor = openSync(folder, 'r')
    try {
      fsyncSync(descriptor)
    } finally {
      closeSync(descriptor)
    }
  } catch {
    /* The write stands without it. */
  }
}

function writeTemp(temp: string, text: string, mode: number): void {
  const descriptor = openSync(temp, 'wx', mode)
  try {
    writeFileSync(descriptor, text)
    fchmodSync(descriptor, mode)
    fsyncSync(descriptor)
  } finally {
    closeSync(descriptor)
  }
}

/**
 * Replaces the existing file at `path` with `text` through a temporary file in `scratch`, which
 * must be on the same filesystem. The temporary file takes the file's mode and is flushed to disk;
 * `precondition` runs last before the rename, and throwing from it leaves the file as it was.
 *
 * @throws The file's EACCES when it isn't writable, the rename's EXDEV when `scratch` is on another
 *   filesystem, and whatever `precondition` throws.
 * @param path - The file to replace.
 * @param text - Its new text.
 * @param options - The scratch folder, and the check that runs before the rename.
 */
export function atomicText(
  path: string,
  text: string,
  options: Readonly<{ scratch: string; precondition: () => void }>,
): void {
  accessSync(path, constants.W_OK)
  const mode = statSync(path).mode & 0o7777
  mkdirSync(options.scratch, { recursive: true })
  const temp = join(options.scratch, `${basename(path)}.${randomUUID()}.tmp`)
  try {
    writeTemp(temp, text, mode)
    options.precondition()
    renameSync(temp, path)
    fsyncFolder(dirname(path))
  } finally {
    rmSync(temp, { force: true })
  }
}
