import { lstatSync, utimesSync } from 'node:fs'
import { join } from 'node:path'

import { type AttributesMatch, attributesMatch } from './attributes-match.ts'
import { lfsPointerLimit } from './lfs-pointer.ts'
import { plainLfsFiles } from './plain-lfs-files.ts'
import { sameBytes } from './same-bytes.ts'
import { unchangedFiles } from './unchanged-files.ts'

/** The checkout, the hook's index and the snapshot, with the paths placeLfs gave their objects. */
export type CarryMtimes = AttributesMatch & Readonly<{ placed: ReadonlySet<string> }>

/**
 * Whether a checkout file plainly smudged holds its object, as the snapshot's copy does: a pointer
 * left in its place differs in size, or, as small as a pointer, in bytes.
 */
function sameObject(from: string, to: string): boolean {
  const { size } = lstatSync(to)
  return size > lfsPointerLimit ? lstatSync(from).size === size : sameBytes(from, to)
}

/**
 * Gives a file of the tree the times of its checkout copy only when both hold the same bytes, so
 * the seeded import cache counts it unchanged rather than hashing it again. A file git holds
 * unchanged is compared byte for byte, or, when placed from LFS, trusted only where the checkout
 * neither converts it nor runs another filter. A .gitattributes that differs carries nothing.
 */
export function carryMtimes({ source, index, target, entries, placed }: CarryMtimes): void {
  if (!attributesMatch({ source, index, target, entries })) return
  const unchanged = unchangedFiles(source, index)
  const candidates = entries.flatMap(({ mode, object, path }) => {
    const match = unchanged.get(path)
    return match?.entry === `${mode} ${object}` ? [{ path, match }] : []
  })
  const lfs = candidates.map(({ path }) => path).filter((path) => placed.has(path))
  const plain = plainLfsFiles(source, index, lfs)
  for (const { path, match } of candidates) {
    const from = join(source, path)
    const to = join(target, path)
    const same = placed.has(path) ? plain.has(path) && sameObject(from, to) : sameBytes(from, to)
    if (same) utimesSync(to, match.atime, match.mtime)
  }
}
