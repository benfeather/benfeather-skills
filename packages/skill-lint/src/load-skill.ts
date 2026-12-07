import { readdir, readFile } from 'node:fs/promises'
import { basename, join, relative, sep } from 'node:path'

import type { Exec } from './exec.ts'
import { listIgnored } from './list-ignored.ts'
import { parseFrontmatter } from './parse-frontmatter.ts'
import { SKILL_MD, type Skill } from './skill.ts'

/** Files an OS or editor drops into folders, never part of a skill. */
const OS_FILES = new Set(['.DS_Store', 'Thumbs.db'])

/**
 * Reads a skill folder from disk as it ships: its file list, its Markdown and its frontmatter,
 * skipping OS litter and every file git ignores.
 *
 * @param dir - Path to the skill folder.
 * @param exec - Runs git.
 * @returns The skill as the rules see it.
 */
export async function loadSkill(dir: string, exec: Exec): Promise<Skill> {
  const [entries, ignored] = await Promise.all([
    readdir(dir, { recursive: true, withFileTypes: true }),
    listIgnored(dir, exec),
  ])
  const files = entries
    .filter((entry) => entry.isFile() && !OS_FILES.has(entry.name))
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .filter((file) => !ignored.has(file))
    .toSorted()
  const markdown = new Map(
    await Promise.all(
      files
        .filter((file) => file.endsWith('.md'))
        .map(async (file) => [file, await readFile(join(dir, file), 'utf8')] as const),
    ),
  )
  return {
    folder: basename(dir),
    files,
    markdown,
    frontmatter: parseFrontmatter(markdown.get(SKILL_MD)),
  }
}
