import { closeSync, fstatSync, openSync, readSync } from 'node:fs'

import type { OutputTail } from './process-output.ts'

/** The most bytes a UTF-8 character takes. */
const MAX_CHAR_BYTES = 4

/**
 * The last `chars` characters of the file at `path`, read from its end alone, so a log of gigabytes
 * costs no more than a short one.
 *
 * @param path - The file
 * @param chars - How many characters to keep
 * @returns Those characters, and whether the file held more
 */
export function logTail(path: string, chars: number): OutputTail {
  const fd = openSync(path, 'r')
  try {
    const { size } = fstatSync(fd)
    const length = Math.min(size, chars * MAX_CHAR_BYTES)
    const buffer = Buffer.alloc(length)
    const read = readSync(fd, buffer, 0, length, size - length)
    const text = buffer.toString('utf8', 0, read)
    return { text: text.slice(-chars), truncated: read < size || text.length > chars }
  } finally {
    closeSync(fd)
  }
}
