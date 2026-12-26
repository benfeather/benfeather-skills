import { escapeRegExp } from './escape-regexp.ts'
import { scrub } from './scrub.ts'

/** Whether a text would tell the grader that its run had skills, or which run it is. */
export type Tells = (text: string) => boolean

/** A path in a folder where an agent keeps its skills, settings or notes. */
const AGENT_PATH = /(?<![^\s'"`;|&()<>])[^\s'"`;|&()<>]*\.(?:claude|codex|agents)(?![\w-])/u

/** The word itself, on its own or in a name: `the spec skill`, `SKILL.md`, `acme-skills:pr`. */
const SKILL_WORD = /(?<![a-z])skills?(?![a-z])/iu

/** How a reply speaks of what a skill told it to do, without the word. */
const SKILL_TALK = /\byour workflow\b|(?<![\w-])docs\/agents(?![\w-])/iu

/**
 * Matches any of some names, or nothing when there are none.
 *
 * @param names - The names.
 * @returns A pattern's source.
 */
function anyOf(names: readonly string[]): string {
  return `(?:${names.map((name) => escapeRegExp(name)).join('|') || '(?!)'})`
}

/** The plugin in a skill's label, `<plugin>:<name>`. */
const PLUGIN = /^.+(?=:)/su

/**
 * Splits labels into the plugins and the names they hold.
 *
 * @param labels - The labels; one without a plugin is all name.
 * @returns Both.
 */
function partsOf(labels: readonly string[]): { plugins: string[]; names: string[] } {
  return {
    plugins: labels.flatMap((label) => PLUGIN.exec(label) ?? []),
    names: labels
      .map((label) => label.slice(label.lastIndexOf(':') + 1))
      .filter((name) => name !== ''),
  }
}

/**
 * Tells which commands touch a skill's files or name one, or hold anything {@link scrub} would
 * replace. A skill or plugin named by one ordinary word, such as `verify`, counts only where the
 * text shows it means the skill: `ours:verify`, `the verify skill`, `skills/verify`.
 *
 * @param labels - Skill, harness, model and run folder names.
 * @returns The test for a command.
 */
export function commandTells(labels: readonly string[]): Tells {
  const { plugins, names } = partsOf(labels)
  const unmistakable = [...plugins, ...names].filter((name) => name.includes('-'))
  const named = new RegExp(
    String.raw`(?<![\w-])(?:${anyOf(unmistakable)}(?![\w-])|${anyOf(plugins)}:(?=\S))`,
    'iu',
  )
  return (text) =>
    [AGENT_PATH, SKILL_WORD, named].some((tell) => tell.test(text)) ||
    scrub(text, labels, () => '') !== text
}

/**
 * Tells which sentences of a reply show that its run had skills: what {@link commandTells} finds,
 * a skill invoked by its name (`/verify`), and talk of the workflow a skill set.
 *
 * @param labels - Skill, harness, model and run folder names.
 * @returns The test for a sentence.
 */
export function replyTells(labels: readonly string[]): Tells {
  const tells = commandTells(labels)
  const invoked = new RegExp(
    String.raw`(?<![\w./-])/${anyOf(partsOf(labels).names)}(?![\w/-])`,
    'iu',
  )
  return (text) => tells(text) || SKILL_TALK.test(text) || invoked.test(text)
}
