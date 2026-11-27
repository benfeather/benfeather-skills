import { closeSync, lstatSync, openSync, readSync } from 'node:fs'

const chunk = 1 << 16
// Reused across calls: the comparison is synchronous, so no two calls share them at once.
const left = Buffer.allocUnsafe(chunk)
const right = Buffer.allocUnsafe(chunk)

/** Whether two open files of `size` bytes read the same, a chunk at a time. */
function sameContent(first: number, second: number, size: number): boolean {
  for (let at = 0; at < size; at += chunk) {
    const read = readSync(first, left, 0, chunk, at)
    if (read === 0 || readSync(second, right, 0, chunk, at) !== read) return false
    if (left.compare(right, 0, read, 0, read) !== 0) return false
  }
  return true
}

/**
 * Whether two paths are regular files holding the same bytes: sizes first, then content, read
 * without filters.
 */
export function sameBytes(first: string, second: string): boolean {
  const size = lstatSync(first, { throwIfNoEntry: false })
  const other = lstatSync(second, { throwIfNoEntry: false })
  if (size?.isFile() !== true || other?.isFile() !== true || size.size !== other.size) return false
  const firstFd = openSync(first, 'r')
  try {
    const secondFd = openSync(second, 'r')
    try {
      return sameContent(firstFd, secondFd, size.size)
    } finally {
      closeSync(secondFd)
    }
  } finally {
    closeSync(firstFd)
  }
}
