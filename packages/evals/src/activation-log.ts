import type { ToolCall } from './transcript.ts'

/** One skill file the agent opened: which skill, the file's path inside it, and the tool that opened it. */
export interface Activation {
  readonly skill: string
  readonly file: string
  readonly tool: string
}

/** Where the skills sit: the sandbox HOME and the skills folder relative to it. */
export interface SkillsLocation {
  readonly home: string
  readonly skillsDir: string
}

/** Characters that end a path in a command line or a JSON string. */
const PATH_TAIL = '[^\\s\'"`;|&<>()]+'

/**
 * Escapes text for use inside a regular expression.
 *
 * @param text - Literal text.
 * @returns The pattern matching it.
 */
function escape(text: string): string {
  return text.replaceAll(/[$()*+.?[\\\]^{|}]/gu, String.raw`\$&`)
}

/**
 * Builds the pattern for skill-file paths, matching the skills folder however the agent
 * spelled HOME: absolute, `~`, `$HOME` or `${HOME}`.
 *
 * @param location - The skills folder.
 * @returns A global pattern matching the path inside the skills folder.
 */
function skillPathPattern(location: SkillsLocation): RegExp {
  const { home, skillsDir } = location
  const roots = [home, '~', '$HOME', '${HOME}'].map((root) => escape(`${root}/${skillsDir}/`))
  return new RegExp(`(?<=${roots.join('|')})${PATH_TAIL}`, 'gu')
}

/**
 * Lists the skill files the agent opened, read from what its tool calls named rather than
 * from what its system prompt held. A path counts when it names a file (its last segment
 * has an extension) without glob characters; each file is listed once, at its first open.
 *
 * @param calls - The run's tool calls, in order.
 * @param location - Where the condition's skills sit in the sandbox.
 * @returns The activation log.
 */
export function activationLog(calls: readonly ToolCall[], location: SkillsLocation): Activation[] {
  const pattern = skillPathPattern(location)
  const seen = new Map<string, Activation>()
  for (const { tool, text } of calls) {
    for (const [path] of text.matchAll(pattern)) {
      const slash = path.indexOf('/')
      const file = path.slice(slash + 1)
      const isFile = slash > 0 && /\.[^/]+$/u.test(file) && !/[*?[]/u.test(file)
      if (isFile && !seen.has(path)) seen.set(path, { skill: path.slice(0, slash), file, tool })
    }
  }
  return [...seen.values()]
}
