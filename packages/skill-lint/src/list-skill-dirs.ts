import { readdir } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * Lists the skill folders in a skills directory: every visible subfolder, sorted.
 *
 * @param skillsDir - The directory holding one folder per skill.
 * @returns The path of each skill folder.
 */
export async function listSkillDirs(skillsDir: string): Promise<string[]> {
  const entries = await readdir(skillsDir, { withFileTypes: true })
  return entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => join(skillsDir, entry.name))
    .toSorted()
}
