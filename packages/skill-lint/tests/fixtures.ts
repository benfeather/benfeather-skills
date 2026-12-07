import { join } from 'node:path'

import type { Exec } from '../src/exec.ts'
import { loadSkill } from '../src/load-skill.ts'
import type { Skill } from '../src/skill.ts'

/** The fixtures folder: one skills directory per rule, plus `clean`, which breaks none. */
export const FIXTURES = join(import.meta.dirname, 'fixtures')

/**
 * A fake `Exec` whose every command succeeds silently: skills-ref finds no error, git ignores nothing.
 *
 * @returns A clean exit with no output.
 */
export function passingExec(): ReturnType<Exec> {
  return Promise.resolve({ exitCode: 0, output: '' })
}

/**
 * Loads the fixture skill `<group>/<folder>`.
 *
 * @param group - The fixture group: a rule id or `clean`.
 * @param folder - The skill folder inside it.
 * @returns The loaded skill.
 */
export function loadFixture(group: string, folder: string): Promise<Skill> {
  return loadSkill(join(FIXTURES, group, folder), passingExec)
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
