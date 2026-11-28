// The sources whose import a staged tree's content times vouch for (verify/content-times.ts): each
// kept the time its cache's file index records, given only when its bytes are those the record was
// made against, so Godot's own md5 records of it stand without a hash.
import { statSync } from 'node:fs'
import { join } from 'node:path'

const vouched = new Map<string, ReadonlyMap<string, number>>()

/**
 * Vouches for the files of the project at `root` that still have the given whole-second times, by
 * path, until the returned release runs.
 */
export function vouchFor(root: string, times: ReadonlyMap<string, number>): () => void {
  vouched.set(root, times)
  return () => {
    vouched.delete(root)
  }
}

/** Whether a source of the project at `root` has the time vouched for it, unchanged since. */
export function isVouched(root: string, source: string): boolean {
  const time = vouched.get(root)?.get(source)
  if (time === undefined) return false
  return statSync(join(root, source), { throwIfNoEntry: false })?.mtimeMs === time * 1000
}
