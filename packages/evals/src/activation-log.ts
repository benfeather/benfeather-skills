import { escapeRegExp } from './escape-regexp.ts'
import type { SkillMention } from './harness.ts'
import { type SkillPath, skillPathsIn, type SkillsLocation } from './skill-paths.ts'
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
export const PROMPT = 'prompt'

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

/** The condition's skills, and where they sit in the sandbox. */
export interface ConditionSkills extends SkillsLocation {
  readonly skills: readonly string[]
}

/**
 * Turns a path a tool call named into its log entry.
 *
 * @param named - The path, and whether the call settled it.
 * @param tool - The tool that named it.
 * @returns The entry; an unresolved path's has a null skill.
 */
function toActivation(named: SkillPath, tool: string): Activation {
  const { path, resolved } = named
  if (!resolved) return { skill: null, file: path, tool }
  const slash = path.indexOf('/')
  return { skill: path.slice(0, slash), file: path.slice(slash + 1), tool }
}

/**
 * Lists the skill files the agent opened, read from what its prompt invoked and its tool calls
 * named rather than from what its system prompt held; a path to a skill the condition lacks opens
 * nothing. {@link skillPathsIn} says how far a call's
 * paths are followed; a path past that is listed with a null skill, so the run reads as unknown
 * rather than as not activated. Each file is listed once, at its first open, and the prompt's
 * skills open first.
 *
 * @param calls - The run's tool calls, in order.
 * @param condition - The condition's skills, and where they sit.
 * @param invoked - The skills the prompt invoked by name, from {@link invokedSkills}.
 * @returns The activation log.
 */
export function activationLog(
  calls: readonly ToolCall[],
  condition: ConditionSkills,
  invoked: readonly string[] = [],
): Activation[] {
  const seen = new Map<string, Activation>(
    invoked.map((skill) => [`${skill}/SKILL.md`, { skill, file: 'SKILL.md', tool: PROMPT }]),
  )
  const opened = calls
    .filter(({ tool }) => !NOT_READERS.has(tool))
    .flatMap(({ tool, text }) =>
      skillPathsIn(text, condition).map((path) => toActivation(path, tool)),
    )
    .filter(({ skill }) => skill === null || condition.skills.includes(skill))
  for (const activation of opened) {
    const key = `${activation.skill ?? ''}/${activation.file}`
    if (!seen.has(key)) seen.set(key, activation)
  }
  return [...seen.values()]
}
