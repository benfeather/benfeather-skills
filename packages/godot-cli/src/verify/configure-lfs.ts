import { join, resolve } from 'node:path'

import { cleanEnv } from '@benfeather-skills/engine-runtime'

import { lfsProcess } from './lfs-process.ts'
import { stagedGit } from './staged-git.ts'
import { onPath } from '../core/on-path.ts'

/**
 * The source's config entries whose keys match `pattern`, as git reads them there, every scope
 * included.
 * @param source - The source.
 * @param pattern - The pattern.
 * @returns The source's config entries whose keys match `pattern`, as git reads them there, every
 *   scope included.
 */
function sourceConfig(source: string, pattern: string): readonly (readonly [string, string])[] {
  const proc = Bun.spawnSync(['git', 'config', '-z', '--get-regexp', pattern], {
    cwd: source,
    env: cleanEnv(),
    stdout: 'pipe',
  })
  // `-z` ends each entry with NUL and parts its key from its value with a newline.
  return proc.stdout
    .toString()
    .split('\0')
    .filter((entry) => entry !== '')
    .map((entry) => {
      const cut = entry.indexOf('\n')
      return [entry.slice(0, cut), entry.slice(cut + 1)] as const
    })
}

/**
 * Points the snapshot's Git LFS at a private store, and returns the checkout's store, where the
 * snapshot's LFS content comes from; undefined when git-lfs isn't installed.
 * @param source - The source.
 * @param common - The common.
 * @param target - The target.
 * @returns The text, or none.
 */
export function configureLfs(source: string, common: string, target: string): string | undefined {
  const fix = 'Run `git lfs fetch` in the checkout, then commit again.'
  // The extensions a pointer names run on smudge, and only the source's config names them.
  for (const [key, value] of sourceConfig(source, '^lfs\\.extension\\.'))
    stagedGit(target, ['config', '--local', key, value], fix)
  // An explicit private store overrides global config. Without a remote, missing objects fail
  // locally rather than downloading or leaving a pointer in the snapshot.
  const privateStore = join(target, '.git/lfs')
  for (const [key, value] of [
    ['lfs.storage', privateStore],
    ['lfs.url', `file://${privateStore}`],
    ['lfs.skipDownloadErrors', 'false'],
    ['filter.lfs.process', lfsProcess],
    ['filter.lfs.required', 'true'],
  ] as const)
    stagedGit(target, ['config', '--local', key, value], fix)
  if (onPath('git-lfs', cleanEnv(), source) === null) return undefined
  const config = Bun.spawnSync(['git', 'config', '--get', 'lfs.storage'], {
    cwd: source,
    env: cleanEnv(),
    stdout: 'pipe',
  })
  return resolve(common, config.stdout.toString().trim() || 'lfs')
}
