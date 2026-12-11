import { createHash } from 'node:crypto'
import { readFileSync, utimesSync } from 'node:fs'
import { join } from 'node:path'

import { type ContentTime, contentTime } from './content-time.ts'
import type { IndexEntry } from './index-entries.ts'
import { recordedTimes } from './recorded-times.ts'

/**
 * The sha256 of a file's bytes, as hex.
 * @param file - The file.
 * @returns The sha256 of a file's bytes, as hex.
 */
const sha256 = (file: string): string =>
  createHash('sha256').update(readFileSync(file)).digest('hex')

/**
 * Gives each regular file of a checked-out tree its content time (contentTime), against the records
 * of the import cache in `cache.root`'s `.godot` (recordedTimes) and the content times of the run
 * that cache comes from, and returns the times it gave and those it kept, the files whose bytes are
 * the ones the cache's records were made against. A file's key is the sha256 of its bytes: an LFS
 * file placed from its object takes the object's OID, which is that sha256, so only other files are
 * read.
 *
 * @param tree - The checked-out tree.
 * @param cache - The folder whose `.godot` holds the import cache the tree will use, and the
 *   content times of the run that left it.
 * @param entries - The tree's index entries.
 * @param placed - The OID of each LFS file placed from its object, by path.
 * @returns What it gives.
 */
export function stampContentTimes(
  tree: string,
  cache: Readonly<{ root: string; times: ReadonlyMap<string, ContentTime> }>,
  entries: readonly IndexEntry[],
  placed: ReadonlyMap<string, string>,
): Readonly<{ given: ReadonlyMap<string, ContentTime>; kept: ReadonlyMap<string, number> }> {
  const last = cache.times
  const recorded = recordedTimes(cache.root)
  const given = new Map<string, ContentTime>()
  const kept = new Map<string, number>()
  for (const { mode, path } of entries) {
    if (mode !== '100644' && mode !== '100755') continue
    const file = join(tree, path)
    const key = placed.get(path) ?? sha256(file)
    const time = contentTime(key, last.get(path), recorded.get(path))
    utimesSync(file, time, time)
    given.set(path, { key, time })
    if (time === last.get(path)?.time && time === recorded.get(path)) kept.set(path, time)
  }
  return { given, kept }
}
