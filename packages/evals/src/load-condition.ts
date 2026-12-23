import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'

import { countWords } from './count-words.ts'
import { EvalsError } from './evals-error.ts'

/** What an agent is given beyond the harness itself: skills and user-level instructions. */
export interface Condition {
  /** The condition folder's name. */
  readonly name: string
  /** The folder holding one folder per skill; it may not exist when the condition has none. */
  readonly skillsDir: string
  /** The skill folders' names, sorted. */
  readonly skills: readonly string[]
  /** The words of its skills' text, as {@link countWords} counts them. */
  readonly words: number
  /** The user-level instructions, verbatim; empty when the condition has none. */
  readonly instructions: string
  /** The commit each of its skill sources was built from, by source; empty for a condition folder. */
  readonly revisions: Readonly<Record<string, string>>
}

/**
 * Reads a condition folder: `skills/<name>/` per skill and `AGENTS.md` for instructions,
 * both optional, so an empty folder is the no-skills condition.
 *
 * @param dir - The condition folder.
 * @returns The condition.
 * @throws EvalsError `bad-condition` when the folder does not exist.
 */
export async function loadCondition(dir: string): Promise<Condition> {
  const isDir = await stat(dir).then(
    (info) => info.isDirectory(),
    () => false,
  )
  if (!isDir) throw new EvalsError('bad-condition', `${dir} is not a condition folder`)
  const skillsDir = join(dir, 'skills')
  const entries = await readdir(skillsDir, { withFileTypes: true }).catch(() => [])
  const skills = entries
    .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
    .map((entry) => entry.name)
    .toSorted()
  const instructions = await readFile(join(dir, 'AGENTS.md'), 'utf8').catch(() => '')
  const words = await countWords(skillsDir, skills)
  return { name: basename(dir), skillsDir, skills, words, instructions, revisions: {} }
}

/**
 * Refuses a run that didn't see exactly its condition's skills: a skill it doesn't hold, such as
 * one the harness ships, or one of its own the harness didn't load. Either way the verdict would
 * not be the condition's.
 *
 * @param condition - The condition the run was under.
 * @param visibleSkills - The skills the harness reported loading, or null when it doesn't say.
 * @throws EvalsError `stray-skills` naming the skills the condition doesn't hold, or
 *   `missing-skills` naming the condition's skills the run didn't see.
 */
export function assertSawCondition(
  condition: Condition,
  visibleSkills: readonly string[] | null,
): void {
  if (visibleSkills === null) return
  const stray = visibleSkills.filter((skill) => !condition.skills.includes(skill))
  if (stray.length > 0) {
    throw new EvalsError(
      'stray-skills',
      `the ${condition.name} run saw skills its condition doesn’t hold: ${stray.join(', ')}`,
    )
  }
  const missing = condition.skills.filter((skill) => !visibleSkills.includes(skill))
  if (missing.length > 0) {
    throw new EvalsError(
      'missing-skills',
      `the ${condition.name} run didn’t see its condition’s skills: ${missing.join(', ')}`,
    )
  }
}
