import { type BigIntStats, lstatSync, utimesSync } from 'node:fs'
import { join } from 'node:path'

import { sameBytes } from './same-bytes.ts'

/** The checkout, the tree built from the commit's index, and the tree's files to carry times to. */
export type CarryMtimes = Readonly<{
  /** The checkout, read only. */
  source: string
  /** The tree. */
  target: string
  /** The tree's regular files, from its root. */
  paths: readonly string[]
  /** How many files to compare at once. */
  workers: number
}>

/** The byte compare between a checkout file and its tree copy. */
export type Compare = (from: string, to: string) => Promise<boolean>

/**
 * What any write to a file moves: its size, its times (ctime even when mtime is restored) and
 * inode.
 */
const identity = ({
  size,
  mtimeNs,
  ctimeNs,
  ino,
}: Readonly<Pick<BigIntStats, 'size' | 'mtimeNs' | 'ctimeNs' | 'ino'>>): string =>
  [size, mtimeNs, ctimeNs, ino].join(' ')

const toDate = (nanos: bigint): Date => new Date(Number(nanos / 1_000_000n))

/**
 * Gives one tree file its checkout copy's times, only once the copy, statted before and after, is
 * seen unchanged around a compare that found the same bytes.
 */
async function carryOne(from: string, to: string, compare: Compare): Promise<void> {
  const before = lstatSync(from, { bigint: true, throwIfNoEntry: false })
  const tree = lstatSync(to, { bigint: true, throwIfNoEntry: false })
  // Sizes that differ, or a file that is no regular file, can't hold the same bytes.
  if (before?.isFile() !== true || tree?.isFile() !== true || before.size !== tree.size) return
  if (!(await compare(from, to))) return
  const after = lstatSync(from, { bigint: true, throwIfNoEntry: false })
  if (after === undefined || identity(after) !== identity(before)) return
  utimesSync(to, toDate(before.atimeNs), toDate(before.mtimeNs))
}

/**
 * Gives each tree file the times of its checkout copy where both provably hold the same bytes, so
 * the seeded import cache counts it unchanged rather than hashing it again. A file carries only
 * when the checkout copy's size, mtime, ctime and inode are the same before and after a byte
 * compare that matched; anything else keeps the tree's own time, which costs a rehash and nothing
 * more.
 *
 * @param compare - The byte compare; the default reads both files, stopping where they differ.
 */
export async function carryMtimes(
  { source, target, paths, workers }: CarryMtimes,
  compare: Compare = sameBytes,
): Promise<void> {
  const queue = [...paths]
  const worker = async () => {
    for (let path = queue.pop(); path !== undefined; path = queue.pop())
      await carryOne(join(source, path), join(target, path), compare)
  }
  await Promise.all(Array.from({ length: Math.max(1, workers) }, worker))
}
