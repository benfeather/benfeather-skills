import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve } from 'node:path'

// What the shell hooks read from a command: the operations that keep the editor current themselves,
// the ones that write changes to keep, and the directory the command runs in.

// These toolkit operations write through the editor (the bridge) or refresh it themselves (merge,
// editor refresh), so the files they change need no reminder. The operation is the first word after
// the launcher and its global flags, so a file named merge.gd in other arguments doesn't count.
export const bridgeCommand =
  /(?:\bgodot-dev|\bsrc\/cli\.ts)["']?(?:\s+(?:--json|--quiet|--project\s+\S+))*\s+(?:mcp\s+(?:call|script-write)|merge|editor\s+refresh)(?=\s|$|["';&|)])/u
// Git and the formatters write changes to keep, which the editor only needs to reread.
export const gitCommand =
  /\bgit\s+(?:merge|rebase|checkout|switch|restore|pull|reset|stash|cherry-pick|revert|am)\b/u
export const formatterCommand =
  /(?:\bgodot-dev|\bsrc\/cli\.ts)(?![\w.-])[^|;&\n]*\b(?:format|check\s+scripts)\b|\b(?:gdscript-formatter|gdformat|oxfmt)\b/u

const shellWord = /("[^"]*"|'[^']*'|[^\s;&|]+)/u.source
const leadingCd = new RegExp(`^cd\\s+${shellWord}$`, 'u')
const gitIn = new RegExp(`^git\\s+-C\\s+${shellWord}\\s`, 'u')

/** The directory every segment's `git -C` names, when they all name the same one. */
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
