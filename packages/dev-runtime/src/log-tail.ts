import { closeSync, fstatSync, openSync, readSync } from 'node:fs'

/** The most bytes a UTF-8 character takes. */
const MAX_CHAR_BYTES = 4

/**
 * The last `chars` characters of the file at `path`, read from its end alone, so a log of
 * gigabytes costs no more than a short one.
 *
 * @param path - The file
 * @param chars - How many characters to keep
 */
export function logTail(path: string, chars: number): string {
  const fd = openSync(path, 'r')
  try {
    const { size } = fstatSync(fd)
    const length = Math.min(size, chars * MAX_CHAR_BYTES)
    const buffer = Buffer.alloc(length)
    const read = readSync(fd, buffer, 0, length, size - length)
    return buffer.toString('utf8', 0, read).slice(-chars)
  } finally {
    closeSync(fd)
  }
}
