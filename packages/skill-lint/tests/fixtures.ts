import { join } from 'node:path'

import { loadSkill } from '../src/load-skill.ts'
import type { Skill } from '../src/skill.ts'

/** The fixtures folder: one skills directory per rule, plus `clean`, which breaks none. */
export const FIXTURES = join(import.meta.dirname, 'fixtures')

/**
 * Loads the fixture skill `<group>/<folder>`.
 *
 * @param group - The fixture group: a rule id or `clean`.
 * @param folder - The skill folder inside it.
 * @returns The loaded skill.
 */
export function loadFixture(group: string, folder: string): Promise<Skill> {
  return loadSkill(join(FIXTURES, group, folder))
}

/**
 * Builds an in-memory skill from Markdown files, for rule edge cases.
 *
 * @param markdown - Each file's text, keyed by its path.
 * @param folder - The skill's folder name.
 * @returns The skill, with empty frontmatter.
 */
export function skillOf(markdown: Record<string, string>, folder = 'memory-skill'): Skill {
  return {
    folder,
    files: Object.keys(markdown).toSorted(),
    markdown: new Map(Object.entries(markdown)),
    frontmatter: {},
  }
}
