import { posix } from 'node:path'

import { expandWords } from './shell-expansion.ts'

/** Where the skills sit: the sandbox HOME and the skills folder relative to it. */
export interface SkillsLocation {
  readonly home: string
  readonly skillsDir: string
}

/** A skill file a tool call's text names. */
export interface SkillPath {
  /** The path inside the skills folder, or the whole path as the text left it when unresolved. */
  readonly path: string
  /** Whether the text alone settles which file it is; the shell alone knows an unresolved one. */
  readonly resolved: boolean
}

/** HOME as a shell word spells it: `$HOME`, `${HOME}`, or a `~` that starts a word. */
const HOME_FORMS = /\$HOME\b|\$\{HOME\}|(?<![\w/.~])~(?=[/\s;&|)"']|$)/gu

/** A quote, escaped or not, inside a word, such as those of `"$dir"/x`, `dir/"$x"` and `dir="$x"`. */
const INNER_QUOTE = /(?<=[\w}])\\?["'](?=\/)|(?<=[/=])\\?["'](?=[\w$/.])/gu

/** A command substitution, whose output only the shell knows. */
const SUBSTITUTION = /\$\([^()]*\)|`[^`]*`/gu

/** What the walk stops at: a command's end, a subshell's bounds, or a word. */
const TOKEN = /[;|&\n]+|[()]|[^\s'"`;|&<>()\\]+/gu

const BOUNDARY = /^[;|&\n()]/u

const ASSIGNMENT = /^([A-Za-z_]\w*)=(.+)$/u

const VARIABLE = /\$(?:\{[A-Za-z_]\w*\}|[A-Za-z_]\w*)/gu

/** Commands that name files without opening them. */
const LISTERS = new Set(['ls', 'find'])

/** A path inside the skills folder that names a skill's file: its last segment has an extension. */
const NAMES_FILE = /\/[^/]*\.[^/]+$/u

/** An unresolved path inside the skills folder that may name a skill's file once expanded. */
const MAY_NAME_FILE = /\/[^/]*[.*?$][^/]*$/u

/** A skill's main file, under a folder only the shell knows. */
const UNKNOWN_SKILL = /^\$.*\/SKILL\.md$/u

/** What a command has settled so far. */
interface ShellState {
  readonly variables: Map<string, string>
  /** The folder a `cd` left the shell in, or undefined in the run's own folder. */
  cwd: string | undefined
  /** The folders to return to as each open subshell ends. */
  readonly outer: (string | undefined)[]
  /** Whether the current command is one of {@link LISTERS}. */
  listing: boolean
  /** Whether the last word was a `cd`, so the next is its folder. */
  changing: boolean
}

/**
 * Resolves a word as a path: from HOME wherever the word holds it (as `--file=<home>/x` does),
 * as it stands when it is absolute or led by a variable, else from the shell's folder.
 *
 * @param word - The word, its assigned variables substituted.
 * @param home - The sandbox HOME.
 * @param cwd - The shell's folder, or undefined in the run's own.
 * @returns The path, or undefined when it is relative to the run's own folder.
 */
function toPath(word: string, home: string, cwd: string | undefined): string | undefined {
  const at = word.indexOf(`${home}/`)
  if (at >= 0) return posix.normalize(word.slice(at))
  if (/^[/$]/u.test(word)) return posix.normalize(word)
  return cwd === undefined ? undefined : posix.join(cwd, word)
}

/**
 * Passes the end of a command or a subshell's bound.
 *
 * @param state - The shell's state, updated in place.
 * @param token - The boundary.
 * @param home - The sandbox HOME, where a bare `cd` goes.
 */
function passBoundary(state: ShellState, token: string, home: string): void {
  if (token === '(') state.outer.push(state.cwd)
  else if (token === ')') state.cwd = state.outer.length > 0 ? state.outer.pop() : state.cwd
  else if (state.changing) state.cwd = home
  state.listing = false
  state.changing = false
}

/**
 * Passes a word, noting what a `cd`, a lister or an assignment settles.
 *
 * @param state - The shell's state, updated in place.
 * @param word - The word, its assigned variables substituted.
 * @param home - The sandbox HOME.
 * @returns Whether the word may name a file the command opens.
 */
function passWord(state: ShellState, word: string, home: string): boolean {
  if (state.changing) {
    state.cwd = toPath(word, home, state.cwd)
    state.changing = false
    return false
  }
  state.changing = word === 'cd'
  state.listing ||= LISTERS.has(word)
  const [, name, value] = ASSIGNMENT.exec(word) ?? []
  if (name !== undefined && value !== undefined) state.variables.set(name, value)
  return !state.changing && !state.listing
}

/**
 * Lists the paths a tool call's text names, following what the text itself settles: `cd`,
 * subshells, `NAME=value`, and what {@link expandWords} expands.
 *
 * @param text - A command, or a tool's input as JSON.
 * @param home - The sandbox HOME.
 * @returns Each path outside the run's own folder; an unresolved one keeps its shell syntax.
 */
function pathsIn(text: string, home: string): SkillPath[] {
  const command = text.replaceAll(HOME_FORMS, () => home).replaceAll(INNER_QUOTE, '')
  const expandable = command.replaceAll(SUBSTITUTION, '$()')
  const state: ShellState = {
    variables: new Map(),
    cwd: undefined,
    outer: [],
    listing: false,
    changing: false,
  }
  return Array.from(command.matchAll(TOKEN), ([token]) => token).flatMap((token): SkillPath[] => {
    if (BOUNDARY.test(token)) {
      passBoundary(state, token, home)
      return []
    }
    const word = token.replaceAll(
      VARIABLE,
      (reference) => state.variables.get(reference.replaceAll(/[${}]/gu, '')) ?? reference,
    )
    const { cwd } = state
    const path = passWord(state, word, home) ? toPath(word, home, cwd) : undefined
    if (path === undefined) return []
    const expanded = expandWords(expandable, [path])
    if (expanded.length === 0) return [{ path, resolved: false }]
    return expanded.flatMap((each) => {
      const resolved = toPath(each, home, cwd)
      return resolved === undefined ? [] : [{ path: resolved, resolved: true }]
    })
  })
}

/**
 * Lists the skill files a tool call's text names, however it spells their paths. A path the text
 * doesn't settle is listed as unresolved when it lies in the skills folder, or names a SKILL.md
 * under a folder the text doesn't settle; any other is left out.
 *
 * @param text - A command, or a tool's input as JSON.
 * @param location - Where the condition's skills sit in the sandbox.
 * @returns The files, in the order the text names them.
 */
export function skillPathsIn(text: string, location: SkillsLocation): SkillPath[] {
  const root = `${location.home}/${location.skillsDir}/`
  return pathsIn(text, location.home).flatMap(({ path, resolved }): SkillPath[] => {
    const inside = path.startsWith(root) ? path.slice(root.length) : undefined
    if (resolved) {
      return inside !== undefined && NAMES_FILE.test(inside) ? [{ path: inside, resolved }] : []
    }
    const maybe = inside === undefined ? UNKNOWN_SKILL.test(path) : MAY_NAME_FILE.test(inside)
    return maybe ? [{ path: path.replace(location.home, () => '~'), resolved }] : []
  })
}
