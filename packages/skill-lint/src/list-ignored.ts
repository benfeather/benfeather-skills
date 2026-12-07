import type { Exec } from './exec.ts'
import { SkillLintError } from './skill-lint-error.ts'

/** What git prints for a folder outside any repository, where nothing is ignored. */
const NOT_A_REPO = 'not a git repository'

/**
 * Lists the files git ignores in a folder: tool caches and build output, which never ship.
 *
 * @param dir - The folder to list.
 * @param exec - Runs git.
 * @returns Each ignored file's POSIX path relative to `dir`; none outside a git repository.
 * @throws SkillLintError `git-failed` when git fails for any other reason.
 */
export async function listIgnored(dir: string, exec: Exec): Promise<ReadonlySet<string>> {
  const { exitCode, output } = await exec([
    'git',
    '-C',
    dir,
    'ls-files',
    '-z',
    '--others',
    '--ignored',
    '--exclude-standard',
  ])
  if (exitCode === 0) return new Set(output.split('\0').filter(Boolean))
  if (output.includes(NOT_A_REPO)) return new Set()
  throw new SkillLintError('git-failed', `git ls-files exited ${exitCode}: ${output.trim()}`)
}
