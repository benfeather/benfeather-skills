import { utimesSync } from 'node:fs'
import { join } from 'node:path'

import type { IndexEntry } from './index-entries.ts'
import { unchangedFiles } from './unchanged-files.ts'

/**
 * Gives each file of the tree the times of its checkout copy when both hold the same object, so the
 * seeded import cache counts it unchanged rather than hashing it again. A file whose content may
 * differ keeps its own times, so its change stays visible.
 *
 * @param source - The checkout, read only.
 * @param index - The index the tree was built from, else the checkout's own.
 */
export function carryMtimes(
  source: string,
  index: string | undefined,
  target: string,
  entries: readonly IndexEntry[],
): void {
  const unchanged = unchangedFiles(source, index)
  for (const { mode, object, path } of entries) {
    const match = unchanged.get(path)
    if (match?.entry === `${mode} ${object}`)
      utimesSync(join(target, path), match.atime, match.mtime)
  }
}
