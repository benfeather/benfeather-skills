// The staged tree's file times, derived from each file's content rather than its checkout. Godot's
// import cache trusts a file whose whole-second mtime matches its record and md5-checks any other,
// so a time is a claim that the cache's record of the file still holds: a time given here is reused
// only on proof that the bytes are the ones the record was made against.
import { keyTime } from './key-time.ts'

/** What a run gave one tree file: the sha256 of its bytes and the time it set. */
export type ContentTime = Readonly<{ key: string; time: number }>

/**
 * The time a tree file with content `key` gets: the last run's, when that run gave this path the
 * same key and the cache still records that time for it; otherwise one other than the cache's
 * record, so Godot md5-checks the file.
 *
 * @param key - The sha256 of the file's bytes.
 * @param last - What the last run whose cache this is gave the path.
 * @param recorded - The time Godot's file index records for the path, when it has one.
 * @returns The time a tree file with content `key` gets.
 */
export function contentTime(key: string, last: ContentTime | undefined, recorded?: number): number {
  if (last !== undefined && last.key === key && recorded === last.time) return last.time
  const time = keyTime(key)
  return time === recorded ? time + 1 : time
}
