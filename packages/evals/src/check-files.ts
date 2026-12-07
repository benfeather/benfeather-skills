import { createHash } from 'node:crypto'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join, relative } from 'node:path'

import { EvalsError } from './evals-error.ts'
import type { Exec } from './exec.ts'

/** `git check-ignore`'s exit code when it ignores none of the paths it was given. */
const NONE_IGNORED = 1

/**
 * Tells whether a path is a folder.
 *
 * @param path - The path.
 * @returns True for a folder; false for anything else or nothing.
 */
export function isDir(path: string): Promise<boolean> {
  return stat(path).then(
    (found) => found.isDirectory(),
    () => false,
  )
}

/**
 * Finds which of a folder's files git ignores, such as a `__pycache__` a check script left.
 * A folder outside any work tree ignores none, and so does one git ignores as a whole, so a
 * fixture kept in an ignored folder still has every file counted.
 *
 * @param dir - The folder.
 * @param files - Its files, relative to it.
 * @param exec - Runs git.
 * @returns The ignored files, as given.
 * @throws EvalsError `command-failed` when git can't tell.
 */
async function gitIgnored(
  dir: string,
  files: readonly string[],
  exec: Exec,
): Promise<ReadonlySet<string>> {
  if (files.length === 0) return new Set()
  const inside = await exec(['git', '-C', dir, 'rev-parse', '--is-inside-work-tree'])
  if (inside.exitCode !== 0 || inside.stdout.trim() !== 'true') return new Set()
  const result = await exec([
    'git',
    '-C',
    dir,
    '-c',
    'core.quotePath=false',
    'check-ignore',
    '--',
    '.',
    ...files,
  ])
  if (result.exitCode === NONE_IGNORED) return new Set()
  if (result.exitCode !== 0) {
    throw new EvalsError(
      'command-failed',
      `git check-ignore in ${dir} exited ${result.exitCode}: ${result.stderr.trim()}`,
    )
  }
  const ignored = new Set(result.stdout.split('\n').filter((path) => path !== ''))
  return ignored.has('.') ? new Set() : ignored
}

/**
 * Digests every file under a folder, at any depth, but those git ignores.
 *
 * @param dir - The folder; a missing one holds no files.
 * @param exec - Runs git.
 * @returns Each file's SHA-256 hex digest, by path relative to the folder, in path order.
 * @throws EvalsError `command-failed` when git can't tell which files it ignores.
 */
export async function digestFiles(dir: string, exec: Exec): Promise<Record<string, string>> {
  if (!(await isDir(dir))) return {}
  const entries = await readdir(dir, { recursive: true, withFileTypes: true })
  const found = entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)))
  const ignored = await gitIgnored(dir, found, exec)
  const files = found.filter((file) => !ignored.has(file)).toSorted()
  const digests = await Promise.all(
    files.map(async (file) => {
      const digest = createHash('sha256')
        .update(await readFile(join(dir, file)))
        .digest('hex')
      return [file, digest] as const
    }),
  )
  return Object.fromEntries(digests)
}
