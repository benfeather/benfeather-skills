import { rm } from 'node:fs/promises'
import { join } from 'node:path'

import type { Exec } from './exec.ts'
import { git } from './git.ts'

/**
 * Says whether a folder sits at one of the locations.
 *
 * @param folder - A folder path relative to the repo's root.
 * @param locations - Folder paths such as `.claude/skills`, relative to any folder of the repo.
 * @returns Whether it does.
 */
function atLocation(folder: string, locations: readonly string[]): boolean {
  return locations.some((location) => folder === location || folder.endsWith(`/${location}`))
}

/**
 * Finds the outermost folder at one of the locations that holds a file.
 *
 * @param file - A file path relative to the repo's root, `/`-separated.
 * @param locations - Folder paths such as `.claude/skills`.
 * @returns The folder, or undefined when the file lies in none.
 */
function skillFolderOf(file: string, locations: readonly string[]): string | undefined {
  const parts = file.split('/').slice(0, -1)
  const folders = parts.map((_, index) => parts.slice(0, index + 1).join('/'))
  return folders.find((folder) => atLocation(folder, locations))
}

/**
 * Finds the folders, at any depth, that sit at one of the locations, among a repo's files.
 *
 * @param files - The repo's file paths, relative to its root, `/`-separated.
 * @param locations - Folder paths such as `.claude/skills`, relative to any folder of the repo.
 * @returns Each such folder holding a file, outermost only, relative to the root, sorted.
 */
function skillFolders(files: readonly string[], locations: readonly string[]): readonly string[] {
  const found = files.flatMap((file) => skillFolderOf(file, locations) ?? [])
  return [...new Set(found)].toSorted()
}

/**
 * Removes a clone's tracked skill folders before an agent starts, so the harness loads none of
 * the repo's own skills. Git is told to skip them in the worktree, so the clone still reads as
 * clean at its commit and the run's diff records no deletion.
 *
 * @param dir - The clone.
 * @param locations - Where harnesses load a repo's skills from, relative to any of its folders.
 * @param exec - Runs commands.
 * @returns The folders removed, relative to the clone's root, sorted.
 * @throws EvalsError `command-failed` when git fails.
 */
export async function stripRepoSkills(
  dir: string,
  locations: readonly string[],
  exec: Exec,
): Promise<readonly string[]> {
  const files = (await git(exec, ['-C', dir, 'ls-files', '-z'])).split('\0').filter(Boolean)
  const folders = skillFolders(files, locations)
  if (folders.length === 0) return folders
  const skipped = files.filter((file) => skillFolderOf(file, locations) !== undefined)
  await git(exec, ['-C', dir, 'update-index', '--skip-worktree', '--', ...skipped])
  await Promise.all(
    folders.map((folder) => rm(join(dir, folder), { recursive: true, force: true })),
  )
  return folders
}
