import { readdir, readFile } from 'node:fs/promises'
import { basename, join, relative, sep } from 'node:path'

import { parseFrontmatter } from './parse-frontmatter.ts'
import { SKILL_MD, type Skill } from './skill.ts'

/** Files an OS or editor drops into folders, never part of a skill. */
const OS_FILES = new Set(['.DS_Store', 'Thumbs.db'])

/**
 * Reads a skill folder from disk: its file list, its Markdown and its frontmatter.
 *
 * @param dir - Path to the skill folder.
 * @returns The skill as the rules see it.
 */
export async function loadSkill(dir: string): Promise<Skill> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true })
  const files = entries
    .filter((entry) => entry.isFile() && !OS_FILES.has(entry.name))
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/'))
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
