import { createHash } from 'node:crypto'
import { closeSync, openSync, readSync } from 'node:fs'

/**
 * A file's SHA-256, read a megabyte at a time: a finished job seals its artifacts with it.
 * @param path - The path.
 * @returns A file's SHA-256, read a megabyte at a time.
 */
export function fileHash(path: string): string {
  const hash = createHash('sha256')
  const fd = openSync(path, 'r')
  const buffer = Buffer.allocUnsafe(1024 * 1024)
  try {
    for (;;) {
      const count = readSync(fd, buffer)
      if (count === 0) break
      hash.update(buffer.subarray(0, count))
    }
  } finally {
    closeSync(fd)
  }
  return hash.digest('hex')
}
