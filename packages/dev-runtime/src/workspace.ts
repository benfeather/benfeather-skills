// The checkout a tool works in, and what its files are: jobs record them to say what they ran on.

import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { git } from './git.ts'

/**
 * A checkout: its root, its git directories, the main checkout its worktrees share, and the tool's
 * state folder in it (`.tmp/<tool>`), where jobs and logs go.
 */
export interface Workspace {
  readonly root: string
  readonly commonDir: string
  readonly mainRoot: string
  readonly isWorktree: boolean
  readonly state: string
  readonly hasGit: boolean
}

/** The checkout's files, tracked and untracked but not ignored, under any of `prefixes`. */
export function files(ws: Workspace, prefixes: readonly string[] = []): string[] {
  const ignored = (path: string) =>
    path
      .split('/')
      .some((part) =>
        ['.git', '.godot', '.tmp', '.fallow', 'node_modules', '.direnv'].includes(part),
      )
  const entries: string[] = []
  const scan = (dir: string) => {
    for (const entry of readdirSync(join(ws.root, dir), { withFileTypes: true })) {
      const path = dir ? `${dir}/${entry.name}` : entry.name
      if (ignored(path)) continue
      if (entry.isDirectory()) scan(path)
      else entries.push(path)
    }
  }
  if (!ws.hasGit) scan('')
  return [
    ...new Set(
      ws.hasGit
        ? git(ws.root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']).split('\0')
        : entries,
    ),
  ]
    .filter(
      (p) =>
        p !== '' &&
        !ignored(p) &&
        existsSync(join(ws.root, p)) &&
        (prefixes.length === 0 || prefixes.some((prefix) => p.startsWith(prefix))),
    )
    .toSorted()
}

/** The files changed since `base` (default HEAD), untracked ones included; every file without git. */
export function changedFiles(ws: Workspace, base?: string): string[] {
  if (!ws.hasGit) return files(ws)
  let changed: string[]
  try {
    changed = git(ws.root, ['diff', '--name-only', '-z', base ?? 'HEAD']).split('\0')
  } catch {
    return files(ws)
  }
  const untracked = git(ws.root, ['ls-files', '-z', '--others', '--exclude-standard']).split('\0')
  const included = new Set(files(ws))
  return [...new Set([...changed, ...untracked])]
    .filter((p) => p !== '' && included.has(p))
    .toSorted()
}

/**
 * A digest of one changed path as it is now: its kind, and a file's executable bit and content, a
 * link's target, or git's diff of a folder (a submodule), so a change of any shows in it.
 */
function pathDigest(ws: Workspace, path: string): string {
  const full = join(ws.root, path)
  const stat = lstatSync(full, { throwIfNoEntry: false })
  if (stat === undefined) return 'deleted'
  const hash = createHash('sha256')
  if (stat.isSymbolicLink()) return hash.update(`link\0${readlinkSync(full)}`).digest('hex')
  if (stat.isFile())
    return hash
      .update(`file\0${(stat.mode & 0o111) === 0 ? '-' : 'x'}\0`)
      .update(readFileSync(full))
      .digest('hex')
  hash.update('folder\0')
  try {
    hash.update(git(ws.root, ['diff', 'HEAD', '--', path]))
  } catch {
    /* A folder with no HEAD to diff against digests by its kind alone. */
  }
  return hash.digest('hex')
}

/**
 * What a job ran on: the revision, a hash of every uncommitted change, and a digest of each path
 * that differs from the revision, so two of them can name the paths between them.
 */
export function provenance(ws: Workspace): unknown {
  const changed = changedFiles(ws)
  const hash = createHash('sha256')
  let head: string | null = null
  let deleted: string[] = []
  if (ws.hasGit)
    try {
      head = git(ws.root, ['rev-parse', '--verify', 'HEAD'])
      hash.update(git(ws.root, ['diff', '--binary', 'HEAD']))
      deleted = git(ws.root, [
        'diff',
        '--no-renames',
        '--name-only',
        '-z',
        '--diff-filter=D',
        'HEAD',
      ])
        .split('\0')
        .filter((path) => path !== '')
    } catch {
      /* An initial commit is optional. */
    }
  for (const path of changed) {
    if (statSync(join(ws.root, path)).isFile())
      hash.update(path).update(readFileSync(join(ws.root, path)))
  }
  return {
    head,
    dirty: head === null || head === '' || changed.length > 0,
    contentHash: hash.digest('hex'),
    changedFiles: changed,
    fileDigests: Object.fromEntries(
      [...changed, ...deleted].toSorted().map((path) => [path, pathDigest(ws, path)]),
    ),
  }
}
