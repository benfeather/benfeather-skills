// The staged tree's file times, derived from each file's content rather than its checkout. Godot's
// import cache trusts a file whose whole-second mtime matches its record and md5-checks any other,
// so a time is a claim that the cache's record of the file still holds: a time given here is reused
// only on proof that the bytes are the ones the record was made against.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, utimesSync } from 'node:fs'
import { join } from 'node:path'

import { fileIndexPath } from '../import/state.ts'
import type { IndexEntry } from './index-entries.ts'

/** What a run gave one tree file: the sha256 of its bytes and the time it set. */
export type ContentTime = Readonly<{ key: string; time: number }>

/** The content times one run gave its tree's files, by path. */
export type ContentTimes = ReadonlyMap<string, ContentTime>

/**
 * The times a run gave, and the files among them that kept the last run's, their bytes the ones the
 * cache's records were made against.
 */
export type Stamped = Readonly<{ given: ContentTimes; kept: ReadonlyMap<string, number> }>

// 1973-03-03 on: long before any time a checkout writes today, so a fresh file never reads as one.
const firstTime = 100_000_000
// About 17 years of whole seconds: a key's first 29 bits pick its time.
const span = 2 ** 29

/** The time a content key maps to, in whole seconds. */
export const keyTime = (key: string): number =>
  firstTime + (Number.parseInt(key.slice(0, 8), 16) % span)

/**
 * The time a tree file with content `key` gets: the last run's, when that run gave this path the
 * same key and the cache still records that time for it; otherwise one other than the cache's
 * record, so Godot md5-checks the file.
 *
 * @param key - The sha256 of the file's bytes.
 * @param last - What the last run whose cache this is gave the path.
 * @param recorded - The time Godot's file index records for the path, when it has one.
 */
export function contentTime(key: string, last: ContentTime | undefined, recorded?: number): number {
  if (last !== undefined && last.key === key && recorded === last.time) return last.time
  const time = keyTime(key)
  return time === recorded ? time + 1 : time
}

/**
 * The times Godot's file index in a project records, by path: each file's own and, for an imported
 * file, its `.import` file's. A `::res://<dir>/::<time>` line opens each folder; a file's line
 * holds its name, then its time and its `.import` file's in the fourth and fifth fields.
 */
export function recordedTimes(project: string): ReadonlyMap<string, number> {
  const times = new Map<string, number>()
  const index = join(project, fileIndexPath)
  if (!existsSync(index)) return times
  let dir = ''
  for (const line of readFileSync(index, 'utf8').split('\n')) {
    const fields = line.split('::')
    if (fields[0] === '' && fields[1]?.startsWith('res://') === true) {
      dir = fields[1].slice('res://'.length)
      continue
    }
    const [name = '', , , time, importTime] = fields
    if (name === '' || time === undefined || importTime === undefined) continue
    times.set(`${dir}${name}`, Number(time))
    times.set(`${dir}${name}.import`, Number(importTime))
  }
  return times
}

/** The sha256 of a file's bytes, as hex. */
const sha256 = (file: string): string =>
  createHash('sha256').update(readFileSync(file)).digest('hex')

/**
 * Gives each regular file of a checked-out tree its content time (contentTime), against the records
 * of the import cache in `cache.root`'s `.godot` (recordedTimes) and the content times of the run
 * that cache comes from, and returns the times it gave and those it kept. A file's key is the
 * sha256 of its bytes: an LFS file placed from its object takes the object's OID, which is that
 * sha256, so only other files are read.
 *
 * @param tree - The checked-out tree.
 * @param cache - The folder whose `.godot` holds the import cache the tree will use, and the
 *   content times of the run that left it.
 * @param entries - The tree's index entries.
 * @param placed - The OID of each LFS file placed from its object, by path.
 */
export function stampContentTimes(
  tree: string,
  cache: Readonly<{ root: string; times: ContentTimes }>,
  entries: readonly IndexEntry[],
  placed: ReadonlyMap<string, string>,
): Stamped {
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
