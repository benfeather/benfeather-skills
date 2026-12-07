import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { spawnExec } from '../src/exec.ts'

/** Git with no user or system config, so a commit never signs or prompts. */
const ENV = {
  PATH: Bun.env['PATH'] ?? '',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'evals',
  GIT_AUTHOR_EMAIL: 'evals@example.invalid',
  GIT_COMMITTER_NAME: 'evals',
  GIT_COMMITTER_EMAIL: 'evals@example.invalid',
}

/**
 * Runs git in a folder, failing the test when git fails.
 *
 * @param dir - The repo.
 * @param args - git's arguments.
 * @returns git's stdout, trimmed.
 */
export async function git(dir: string, ...args: string[]): Promise<string> {
  const { exitCode, stdout, stderr } = await spawnExec(['git', '-C', dir, ...args], { env: ENV })
  if (exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${stderr}`)
  return stdout.trim()
}

/**
 * Writes files into a folder, creating the folders they need.
 *
 * @param dir - The root.
 * @param files - Relative path to text.
 */
export async function writeFiles(
  dir: string,
  files: Readonly<Record<string, string>>,
): Promise<void> {
  await Promise.all(
    Object.entries(files).map(async ([path, text]) => {
      await mkdir(dirname(join(dir, path)), { recursive: true })
      await writeFile(join(dir, path), text)
    }),
  )
}

/**
 * Makes a repo holding the files in one commit.
 *
 * @param dir - A missing folder for the repo.
 * @param files - Relative path to text.
 * @returns The commit's id.
 */
export async function makeRepo(
  dir: string,
  files: Readonly<Record<string, string>>,
): Promise<string> {
  await mkdir(dir, { recursive: true })
  await git(dir, 'init', '--quiet', '--initial-branch=main')
  await writeFiles(dir, files)
  await git(dir, 'add', '--all')
  await git(dir, 'commit', '--quiet', '-m', 'Add skills')
  return git(dir, 'rev-parse', 'HEAD')
}

/**
 * A SKILL.md with the given frontmatter name.
 *
 * @param name - The skill's name.
 * @returns Its text.
 */
export function skillFile(name: string): string {
  return `---\nname: ${name}\ndescription: The ${name} skill.\n---\n\n# ${name}\n`
}
