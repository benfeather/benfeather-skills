import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { stagedGit } from './staged-git.ts'

/**
 * Creates private Git metadata at target, with reads falling back to the source's objects.
 * @param source - The source.
 * @param target - The target.
 * @returns The text.
 */
export function initStagedRepo(source: string, target: string): string {
  const fix =
    'Check the repository and that there is room for a temporary checkout, then commit again.'
  const format = stagedGit(source, ['rev-parse', '--show-object-format'], fix)
  const objects = stagedGit(
    source,
    ['rev-parse', '--path-format=absolute', '--git-path', 'objects'],
    fix,
  )
  stagedGit(target, ['init', '--quiet', '--template=', `--object-format=${format}`], fix)
  const gitFolder = join(target, '.git')
  mkdirSync(join(gitFolder, 'objects/info'), { recursive: true })
  writeFileSync(join(gitFolder, 'objects/info/alternates'), `${objects}\n`)
  stagedGit(target, ['config', 'submodule.recurse', 'false'], fix)
  stagedGit(target, ['config', 'core.hooksPath', join(gitFolder, 'hooks')], fix)
  stagedGit(target, ['config', 'core.fsmonitor', 'false'], fix)
  // restatIndex rewrites one plain, checksummed index file.
  for (const key of ['core.splitIndex', 'index.skipHash', 'index.sparse'])
    stagedGit(target, ['config', key, 'false'], fix)
  return gitFolder
}
