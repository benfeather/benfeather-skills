import { escapeRegExp } from './escape-regexp.ts'
import type { SkillMention } from './harness.ts'
import { expandWords } from './shell-expansion.ts'
import type { ToolCall } from './transcript.ts'

/**
 * One skill file the agent opened: which skill, the file's path inside it, and the tool that
 * opened it, or {@link PROMPT} when the prompt invoked the skill by name.
 */
export interface Activation {
  readonly skill: string
  readonly file: string
  readonly tool: string
}

/** The {@link Activation} tool of a skill the prompt invoked by name, which loaded its SKILL.md. */
const PROMPT = 'prompt'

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

/** Where the skills sit: the sandbox HOME and the skills folder relative to it. */
export interface SkillsLocation {
  readonly home: string
  readonly skillsDir: string
}

/** Characters that end a path in a command line or a JSON string, whose quotes are escaped. */
const PATH_TAIL = '[^\\s\'"`;|&<>()\\\\]+'

/**
 * Builds the pattern for skill-file paths, matching the skills folder however the agent
 * spelled HOME: absolute, `~`, `$HOME` or `${HOME}`.
 *
 * @param location - The skills folder.
 * @returns A global pattern matching the path inside the skills folder.
 */
function skillPathPattern(location: SkillsLocation): RegExp {
  const { home, skillsDir } = location
  const roots = [home, '~', '$HOME', '${HOME}'].map((root) => escapeRegExp(`${root}/${skillsDir}/`))
  return new RegExp(`(?<=${roots.join('|')})${PATH_TAIL}`, 'gu')
}

/**
 * Lists the skill files the agent opened, read from what its prompt invoked and its tool calls
 * named rather than from what its system prompt held. A call's paths are expanded as its shell
 * would (brace lists, and the variables of its `for` loops over literal words), and a path still
 * holding shell syntax is left out. A path counts when it names a file (its last segment has an
 * extension); each file is listed once, at its first open, and the prompt's skills open first.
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
  const pattern = skillPathPattern(location)
  const seen = new Map<string, Activation>(
    invoked.map((skill) => [`${skill}/SKILL.md`, { skill, file: 'SKILL.md', tool: PROMPT }]),
  )
  for (const { tool, text } of calls) {
    const paths = expandWords(
      text,
      Array.from(text.matchAll(pattern), ([path]) => path),
    )
    for (const path of paths) {
      const slash = path.indexOf('/')
      const file = path.slice(slash + 1)
      const isFile = slash > 0 && /\.[^/]+$/u.test(file)
      if (isFile && !seen.has(path)) seen.set(path, { skill: path.slice(0, slash), file, tool })
    }
  }
  return [...seen.values()]
}
