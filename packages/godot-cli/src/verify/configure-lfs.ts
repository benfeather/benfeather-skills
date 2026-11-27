import { join, resolve } from 'node:path'

import { cleanEnv } from 'dev-runtime'

import { lfsProcess } from './lfs-process.ts'
import { stagedGit } from './staged-git.ts'

/**
 * Points the snapshot's Git LFS at a private store, and returns the checkout's store, where the
 * snapshot's LFS content comes from; undefined when git-lfs isn't installed.
 */
export function configureLfs(source: string, common: string, target: string): string | undefined {
  const fix = 'Run `git lfs fetch` in the checkout, then commit again.'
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
  if (Bun.which('git-lfs') === null) return undefined
  const config = Bun.spawnSync(['git', 'config', '--get', 'lfs.storage'], {
    cwd: source,
    env: cleanEnv(),
    stdout: 'pipe',
  })
  return resolve(common, config.stdout.toString().trim() || 'lfs')
}
