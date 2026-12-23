import { escapeRegExp } from './escape-regexp.ts'
import type { SkillMention } from './harness.ts'
import { skillPathsIn, type SkillsLocation } from './skill-paths.ts'
import type { ToolCall } from './transcript.ts'

/**
 * One skill file the agent opened: which skill, the file's path inside it, and the tool that
 * opened it, or {@link PROMPT} when the prompt invoked the skill by name. A null skill is an
 * unknown: `file` is then the path the tool call spelled, which only its shell could resolve.
 */
export interface Activation {
  readonly skill: string | null
  readonly file: string
  readonly tool: string
}

/** The {@link Activation} tool of a skill the prompt invoked by name, which loaded its SKILL.md. */
const PROMPT = 'prompt'

/** Tools whose input can name a skill file, in a pattern or in prose, without opening one. */
const NOT_READERS = new Set(['Glob', 'Write', 'Edit'])

/** Characters a skill's name may hold, so a mention followed by one names a longer skill. */
const NAME_CHAR = String.raw`[\w:-]`

/**
 * Lists the skills a prompt invokes by name, which the harness loads with no tool call.
 *
 * @param prompt - The prompt.
 * @param mention - How the harness's prompts invoke a skill.
 * @param skills - The condition's skills; a mention of any other loads nothing.
 * @returns The invoked skills, in the order the prompt first names them.
 */
export function invokedSkills(
  prompt: string,
  mention: SkillMention,
  skills: readonly string[],
): string[] {
  const at = (skill: string): number => {
    const name = escapeRegExp(`${mention.sigil}${skill}`)
    const pattern = mention.anywhere
      ? new RegExp(`(?<!${NAME_CHAR})${name}(?!${NAME_CHAR})`, 'u')
      : new RegExp(`^\\s*${name}(?=\\s|$)`, 'u')
    return prompt.search(pattern)
  }
  return skills
    .map((skill) => ({ skill, index: at(skill) }))
    .filter(({ index }) => index >= 0)
    .toSorted((a, b) => a.index - b.index)
    .map(({ skill }) => skill)
}

/**
 * Lists the skill files the agent opened, read from what its prompt invoked and its tool calls
 * named rather than from what its system prompt held. {@link skillPathsIn} says how far a call's
 * paths are followed; a path past that is listed with a null skill, so the run reads as unknown
 * rather than as not activated. Each file is listed once, at its first open, and the prompt's
 * skills open first.
 *
 * @param calls - The run's tool calls, in order.
 * @param location - Where the condition's skills sit in the sandbox.
 * @param invoked - The skills the prompt invoked by name, from {@link invokedSkills}.
 * @returns The activation log.
 */
export function activationLog(
  calls: readonly ToolCall[],
  location: SkillsLocation,
  invoked: readonly string[] = [],
): Activation[] {
  const seen = new Map<string, Activation>(
    invoked.map((skill) => [`${skill}/SKILL.md`, { skill, file: 'SKILL.md', tool: PROMPT }]),
  )
  for (const { tool, text } of calls.filter((call) => !NOT_READERS.has(call.tool))) {
    for (const { path, resolved } of skillPathsIn(text, location)) {
      const slash = path.indexOf('/')
      const opened = resolved
        ? { skill: path.slice(0, slash), file: path.slice(slash + 1), tool }
        : { skill: null, file: path, tool }
      if (!seen.has(path)) seen.set(path, opened)
    }
  }
  return [...seen.values()]
}
