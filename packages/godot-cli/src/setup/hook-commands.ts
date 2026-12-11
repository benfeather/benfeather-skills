import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, resolve } from 'node:path'

import { type ShellSegment, shellSegments } from './shell-segments.ts'

// What the shell hooks read from a command: the operations that keep the editor current themselves,
// the ones that write changes to keep, the directory the command runs in, and whether it may run.

// These toolkit operations write through the editor (the bridge) or refresh it themselves (merge,
// editor refresh), so the files they change need no reminder. The operation is the first word after
// the launcher and its global flags, so a file named merge.gd in other arguments doesn't count.
export const bridgeCommand =
  /(?:\bgodot-cli|\bsrc\/cli\.ts)["']?(?:\s+(?:--json|--quiet|--project\s+\S+))*\s+(?:mcp\s+(?:call|script-write)|merge|editor\s+refresh)(?=\s|$|["';&|)])/u
// Git and the formatters write changes to keep, which the editor only needs to reread.
export const gitCommand =
  /\bgit\s+(?:merge|rebase|checkout|switch|restore|pull|reset|stash|cherry-pick|revert|am)\b/u
export const formatterCommand =
  /(?:\bgodot-cli|\bsrc\/cli\.ts)(?![\w.-])[^|;&\n]*\b(?:format|check\s+scripts)\b|\b(?:gdscript-formatter|gdformat|oxfmt)\b/u

const shellWord = /("[^"]*"|'[^']*'|[^\s;&|]+)/u.source
const leadingCd = new RegExp(`^cd\\s+${shellWord}$`, 'u')
const gitIn = new RegExp(`^git\\s+-C\\s+${shellWord}\\s`, 'u')

/**
 * The directory every segment's `git -C` names, when they all name the same one.
 * @param segments - The segments.
 * @returns The directory every segment's `git -C` names, when they all name the same one.
 */
function sharedGitDirectory(segments: readonly string[]): string | undefined {
  const dirs = segments.map((segment) => gitIn.exec(segment)?.[1])
  return dirs.length > 0 && dirs.every((dir) => dir !== undefined && dir === dirs[0])
    ? dirs[0]
    : undefined
}

/**
 * The directory a shell command runs in: the target of a leading `cd`, or of `git -C` when every
 * command in it is git run there; otherwise the session's. A session in one checkout that drives a
 * worktree by absolute paths has such a command checked in the worktree, so other sessions' changes
 * in its own checkout are not blamed on it.
 * @param command - The command.
 * @param cwd - The folder it runs in.
 * @returns The directory a shell command runs in.
 */
export function commandDirectory(command: string, cwd: string): string {
  const segments = command
    .split(/&&|\|\||[;|\n]/u)
    .map((segment) => segment.trim())
    .filter((segment) => segment !== '')
  // A shell word is never empty, so a matched target is a non-empty string.
  const target = leadingCd.exec(segments[0] ?? '')?.[1] ?? sharedGitDirectory(segments)
  if (target === undefined) return cwd
  const dir = resolve(
    cwd,
    target.replace(/^(['"])(.*)\1$/u, '$2').replace(/^~(?=\/|$)/u, homedir()),
  )
  return existsSync(dir) ? dir : cwd
}

/** What the shell hook says of a command before it runs: refuse it, or let it run with a note. */
export type ShellVerdict = Readonly<{ kind: 'block' | 'warn'; reason: string }>

// Words before the program that leave it the program run: shell keywords, `VAR=value`
// assignments, redirections, and launchers whose own options and arguments come first.
const keywords = new Set(['!', '{', 'if', 'then', 'else', 'elif', 'do', 'while', 'until', 'time'])
const launchers = new Set([
  'builtin',
  'command',
  'env',
  'exec',
  'nice',
  'nohup',
  'setsid',
  'stdbuf',
  'sudo',
  'timeout',
  'xvfb-run',
])
const assignment = /^[A-Za-z_]\w*=/u
const redirection = /^\d*[<>]/u
// A launcher's option, `env`'s assignment, or `timeout`'s and `nice`'s number.
const launcherArgument = /^(?:-.*|[A-Za-z_]\w*=.*|\d+(?:\.\d+)?[smhd]?)$/u

// The engines' binaries, versioned or not (`godot4`, `Godot_v4.3-stable_linux.x86_64`), but not
// their tools (`godot-cli`).
const engineBinary = /^(godot|blender)(?:[._-]?v?\d[\w.-]*)?$/iu

const engineAdvice = {
  godot:
    'Run Godot through godot-cli: `godot-cli engine run` for a script or headless check, `godot-cli render run` for a drawn run, `godot-cli editor start` for the editor, `godot-cli export` for builds, `godot-cli engine run -- --help` for its options; `godot-cli help` lists the rest.',
  blender:
    'Run Blender through blender-cli: `blender-cli run [--gpu] [--blend FILE] SCRIPT` for a script, `blender-cli gui` for the GUI; `blender-cli --help` lists the rest.',
} as const

/**
 * The index of the program a command's words run, or -1 when they run none.
 * @param words - The words.
 * @returns The index of the program a command's words run, or -1 when they run none.
 */
function programIndex(words: readonly string[]): number {
  let launched = false
  for (const [index, word] of words.entries()) {
    const skipped =
      keywords.has(word) ||
      assignment.test(word) ||
      redirection.test(word) ||
      (launched && launcherArgument.test(word))
    if (launchers.has(word)) launched = true
    else if (!skipped) return index
  }
  return -1
}

/**
 * The git subcommand a command's words run after `git` at `index`, skipping git's own options.
 * @param words - The words.
 * @param index - The index.
 * @returns The git subcommand a command's words run after `git` at `index`, skipping git's own
 *   options.
 */
function gitSubcommand(words: readonly string[], index: number): string | undefined {
  const rest = words.slice(index + 1)
  const at = rest.findIndex(
    (word, i) => !word.startsWith('-') && !/^-[Cc]$/u.test(rest[i - 1] ?? ''),
  )
  return rest[at]
}

/**
 * The engine a bare engine call runs, as the key of its advice, or null.
 * @param segment - The segment.
 * @returns The engine a bare engine call runs, as the key of its advice, or null.
 */
function bareEngine(segment: ShellSegment): keyof typeof engineAdvice | null {
  const program = segment.words[programIndex(segment.words)]
  const match = program === undefined ? null : engineBinary.exec(basename(program))
  if (match === null) return null
  return match[1]?.toLowerCase() === 'godot' ? 'godot' : 'blender'
}

function pipedCommit(segment: ShellSegment): boolean {
  const index = programIndex(segment.words)
  return (
    segment.piped &&
    segment.words[index] === 'git' &&
    gitSubcommand(segment.words, index) === 'commit'
  )
}

/**
 * Checks a shell command before it runs: a bare `godot` or `blender` call is refused, since it
 * skips the engine pool, memory claim and GPU lease the dev tools hold, and a `git commit` piped on
 * draws a warning, since the pipe hides the commit gate's exit status.
 *
 * @param command - The shell line the agent is about to run.
 * @returns The verdict, or null when the command is fine.
 */
export function shellGuard(command: string): ShellVerdict | null {
  const segments = shellSegments(command)
  for (const segment of segments) {
    const engine = bareEngine(segment)
    if (engine !== null)
      return {
        kind: 'block',
        reason: `A bare \`${engine}\` call skips the engine pool, memory claim and GPU lease that agents share. ${engineAdvice[engine]}`,
      }
  }
  return segments.some((segment) => pipedCommit(segment))
    ? {
        kind: 'warn',
        reason:
          "This pipes `git commit`'s output, so the shell reports the last command's exit status and a failed commit gate reads as a pass. Check the commit landed (`git log -1`), or run it unpiped.",
      }
    : null
}
