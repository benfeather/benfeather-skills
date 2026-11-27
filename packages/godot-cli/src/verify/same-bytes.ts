import { lstatSync } from 'node:fs'
import { type FileHandle, open } from 'node:fs/promises'

// Large enough that a big asset costs few reads, small enough that a differing one stops early.
const chunk = 1 << 20

/** Whether two open files of `size` bytes read the same, stopping at the first chunk that differs. */
async function sameContent(first: FileHandle, second: FileHandle, size: number): Promise<boolean> {
  const length = Math.min(chunk, size)
  const left = Buffer.allocUnsafe(length)
  const right = Buffer.allocUnsafe(length)
  for (let at = 0; at < size; at += length) {
    const [ours, theirs] = await Promise.all([
      first.read(left, 0, length, at),
      second.read(right, 0, length, at),
    ])
    const read = ours.bytesRead
    if (read === 0 || theirs.bytesRead !== read) return false
    if (left.compare(right, 0, read, 0, read) !== 0) return false
  }
  return true
}

/**
 * Whether two paths are regular files holding the same bytes: sizes first, then content, read
 * without filters.
 */
export async function sameBytes(first: string, second: string): Promise<boolean> {
  const size = lstatSync(first, { throwIfNoEntry: false })
  const other = lstatSync(second, { throwIfNoEntry: false })
  if (size?.isFile() !== true || other?.isFile() !== true || size.size !== other.size) return false
  const firstHandle = await open(first, 'r')
  try {
    const secondHandle = await open(second, 'r')
    try {
      return await sameContent(firstHandle, secondHandle, size.size)
    } finally {
      await secondHandle.close()
    }
  } finally {
    await firstHandle.close()
  }
}
