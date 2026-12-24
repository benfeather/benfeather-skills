import { PROMPT } from './activation-log.ts'
import { escapeRegExp } from './escape-regexp.ts'
import type { StoredRun } from './read-runs.ts'

/** A skill, and how many of the runs counted for it opened one of its files. */
export interface SkillOpens {
  readonly skill: string
  readonly opened: number
  readonly runs: number
}

/**
 * How a condition's agents came to its skills. A briefed run's openings show that the agent does
 * as it is told; only an unprompted one shows that the skill is found.
 */
export interface SkillReach {
  /** Each skill a run was told to use, by its instructions or its prompt, over the runs told. */
  readonly briefed: readonly SkillOpens[]
  /** Each skill a run opened without being told to, over the runs not told. */
  readonly unprompted: readonly SkillOpens[]
  /** How many runs opened a skill file their log can't name, so may have opened more than is counted. */
  readonly unknown: number
}

/**
 * Tells whether instructions name a skill: with its source (`ours:verify`), or as a path, a
 * command or code (`/verify`, `$verify`, or in backticks). The bare word doesn't count, since
 * skills have names such as `start`.
 *
 * @param instructions - The instructions.
 * @param skill - The skill, as installed.
 * @returns True when they do.
 */
function names(instructions: string, skill: string): boolean {
  const at = skill.lastIndexOf(':') + 1
  const [source, name] = [escapeRegExp(skill.slice(0, at)), escapeRegExp(skill.slice(at))]
  const mention = at === 0 ? `[\`/$]${name}` : `(?:[\`/$]|${source})${name}`
  return new RegExp(`${mention}(?![\\w:-])`, 'u').test(instructions)
}

/** A run, as reach is counted from it. */
interface Reached {
  readonly told: ReadonlySet<string>
  readonly opened: ReadonlySet<string>
}

/**
 * Reads which skills a run was told to use, and which it opened.
 *
 * @param run - The run.
 * @param instructions - The user-level instructions it got.
 * @returns Both.
 */
function reachedBy(run: StoredRun, instructions: string): Reached {
  const { activation, record } = run
  const invoked = new Set(
    activation.filter(({ tool }) => tool === PROMPT).map(({ skill }) => skill),
  )
  return {
    told: new Set(
      record.skills.filter((skill) => invoked.has(skill) || names(instructions, skill)),
    ),
    opened: new Set(
      record.skills.filter((skill) => activation.some((entry) => entry.skill === skill)),
    ),
  }
}

/**
 * Counts, for each skill, the runs that opened it.
 *
 * @param skills - The skills.
 * @param runs - The runs.
 * @param counts - Whether a run counts for a skill.
 * @returns The counts, for each skill some run counts for.
 */
function opensOf(
  skills: readonly string[],
  runs: readonly Reached[],
  counts: (run: Reached, skill: string) => boolean,
): SkillOpens[] {
  return skills
    .map((skill) => {
      const counted = runs.filter((run) => counts(run, skill))
      const opened = counted.filter((run) => run.opened.has(skill)).length
      return { skill, opened, runs: counted.length }
    })
    .filter(({ runs: counted }) => counted > 0)
}

/**
 * Finds how a condition's runs came to its skills.
 *
 * @param runs - The condition's runs.
 * @returns The reach, or null when they have no skills, or one was recorded before its
 *   instructions were.
 */
export function skillReach(runs: readonly StoredRun[]): SkillReach | null {
  const skills = [...new Set(runs.flatMap(({ record }) => record.skills))]
  const reached = runs.flatMap((run) => {
    const { instructions } = run.record
    return instructions === undefined ? [] : [reachedBy(run, instructions)]
  })
  if (skills.length === 0 || reached.length < runs.length) return null
  return {
    briefed: opensOf(skills, reached, ({ told }, skill) => told.has(skill)),
    unprompted: opensOf(skills, reached, ({ told }, skill) => !told.has(skill)).filter(
      ({ opened }) => opened > 0,
    ),
    unknown: runs.filter(({ activation }) => activation.some(({ skill }) => skill === null)).length,
  }
}
