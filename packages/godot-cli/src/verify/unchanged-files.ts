import { lstatSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { stagedGit } from './staged-git.ts'

/** A checkout file whose content its index records: the entry, and the file's own times. */
export type UnchangedFile = Readonly<{ entry: string; atime: Date; mtime: Date }>

const fix = 'Check the index with git status, then commit again.'
// The tag `H` marks a plain cached entry: assume-unchanged, skip-worktree and the rest are left out.
const listed =
  /H (\d{6}) ([0-9a-f]+) 0\t([^\0]*)\0 {2}ctime: (\d+):(\d+)\n {2}mtime: (\d+):(\d+)\n {2}dev: \d+\tino: (\d+)\n {2}uid: (\d+)\tgid: (\d+)\n {2}size: (\d+)\tflags: [0-9a-f]+\n?/gu
const word = 0xffff_ffffn
const second = 1_000_000_000n

/**
 * A file's stat data as Git's check compares it (mode, times, inode, owner and size, in 32-bit
 * fields), with its times, or null unless it is a regular file.
 */
function observe(file: string): Readonly<{ stat: string; atime: Date; mtime: Date }> | null {
  const stat = lstatSync(file, { bigint: true, throwIfNoEntry: false })
  if (stat?.isFile() !== true) return null
  const mode = (stat.mode & 0o100n) === 0n ? '100644' : '100755'
  const ids = [stat.ino, stat.uid, stat.gid, stat.size].map((value) => value & word)
  return {
    stat: [mode, stat.ctimeNs, stat.mtimeNs, ...ids].join(' '),
    atime: new Date(Number(stat.atimeNs / 1_000_000n)),
    mtime: new Date(Number(stat.mtimeNs / 1_000_000n)),
  }
}

/** Nanoseconds from an index's seconds and nanoseconds fields. */
const nanos = (seconds = '0', fraction = '0'): bigint => BigInt(seconds) * second + BigInt(fraction)

/**
 * The files of a checkout whose content equals what its index records (`index`, else its own),
 * judged from stat data alone, as Git judges it: the index is only read, and no file is hashed or
 * filtered. Each maps its path to `<mode> <object>`, with the file's times.
 */
export function unchangedFiles(source: string, index?: string): ReadonlyMap<string, UnchangedFile> {
  const path =
    index ?? stagedGit(source, ['rev-parse', '--path-format=absolute', '--git-path', 'index'], fix)
  const indexTime = statSync(path, { bigint: true, throwIfNoEntry: false })?.mtimeNs
  if (indexTime === undefined) return new Map()
  const output = stagedGit(source, ['ls-files', '--stage', '-v', '--debug', '-z'], fix, {
    env: { GIT_OPTIONAL_LOCKS: '0', ...(index === undefined ? {} : { GIT_INDEX_FILE: index }) },
    raw: true,
  })
  const unchanged = new Map<string, UnchangedFile>()
  for (const [, mode, object, file = '', cs, cn, ms, mn, ...ids] of output.matchAll(listed)) {
    const mtime = nanos(ms, mn)
    // A file written in its index's second may have changed unseen (Git may judge by whole seconds).
    if (mtime / second >= indexTime / second) continue
    const seen = observe(join(source, file))
    if (seen?.stat !== [mode, nanos(cs, cn), mtime, ...ids].join(' ')) continue
    unchanged.set(file, { entry: `${mode} ${object}`, atime: seen.atime, mtime: seen.mtime })
  }
  return unchanged
}
