import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'

import { EvalsError } from './evals-error.ts'

/** What an agent is given beyond the harness itself: skills and user-level instructions. */
export interface Condition {
  /** The condition folder's name. */
  readonly name: string
  /** The folder holding one folder per skill; it may not exist when the condition has none. */
  readonly skillsDir: string
  /** The skill folders' names, sorted. */
  readonly skills: readonly string[]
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
  return { name: basename(dir), skillsDir, skills, instructions, revisions: {} }
}
