import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

/** What marks a file of a skill as text an agent reads, rather than a script or metadata. */
const TEXT_FILE = '.md'

/**
 * Counts the words, split at whitespace as `wc -w` does, of every Markdown file in the skills:
 * each SKILL.md, frontmatter included, and its references at any depth.
 *
 * @param skillsDir - The folder holding one folder per skill.
 * @param skills - The skill folders' names.
 * @returns The words in all of them.
 */
export async function countWords(skillsDir: string, skills: readonly string[]): Promise<number> {
  const listings = await Promise.all(
    skills.map((skill) =>
      readdir(join(skillsDir, skill), { recursive: true, withFileTypes: true }),
    ),
  )
  const texts = await Promise.all(
    listings
      .flat()
      .filter((entry) => entry.isFile() && entry.name.endsWith(TEXT_FILE))
      .map((entry) => readFile(join(entry.parentPath, entry.name), 'utf8')),
  )
  return texts.reduce((words, text) => words + (text.match(/\S+/gu)?.length ?? 0), 0)
}
