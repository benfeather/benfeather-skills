import { constants, copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

import { cleanEnv } from 'dev-runtime'

import { stagedGit } from './staged-git.ts'

/** Configures a private LFS store, seeding only the LFS objects the snapshot references. */
export function seedLfs(source: string, common: string, target: string, tree: string): void {
  const fix = 'Run `git lfs fetch` in the checkout, then commit again.'
  // An explicit private store overrides global config. Without a remote, missing objects fail
  // locally rather than downloading or leaving a pointer in the snapshot.
  const privateStore = join(target, '.git/lfs')
  for (const [key, value] of [
    ['lfs.storage', privateStore],
    ['lfs.url', `file://${privateStore}`],
    ['lfs.skipDownloadErrors', 'false'],
    ['filter.lfs.process', 'git-lfs filter-process'],
    ['filter.lfs.required', 'true'],
  ] as const)
    stagedGit(target, ['config', '--local', key, value], fix)
  if (Bun.which('git-lfs') === null) return
  const config = Bun.spawnSync(['git', 'config', '--get', 'lfs.storage'], {
    cwd: source,
    env: cleanEnv(),
    stdout: 'pipe',
  })
  const storage = resolve(common, config.stdout.toString().trim() || 'lfs')
  const paths = new Set(
    stagedGit(target, ['lfs', 'ls-files', '--long', tree], fix)
      .split('\n')
      .flatMap((line) => /^([a-f0-9]{64}) [-*] /u.exec(line)?.[1] ?? []),
  )
  for (const oid of paths) {
    const object = join('objects', oid.slice(0, 2), oid.slice(2, 4), oid)
    const from = join(storage, object)
    if (!existsSync(from)) continue
    const to = join(privateStore, object)
    mkdirSync(dirname(to), { recursive: true })
    copyFileSync(from, to, constants.COPYFILE_FICLONE)
  }
}
