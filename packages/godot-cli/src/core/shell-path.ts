// Paths as a caller's shell names them: a relative one is taken from the shell's directory, as its
// globs are, when that directory lies in the checkout.
import { isAbsolute, relative, resolve, sep } from 'node:path'

import type { Workspace } from '@benfeather-skills/engine-runtime'

const within = (folder: string, path: string) => path.startsWith(folder + sep)

const shellRelative = (path: string) => !isAbsolute(path) && !/^(?:user|res):\/\//u.test(path)

/**
 * Where a relative path is taken from: the shell's directory, as its globs are, when it lies in the
 * checkout, as it does for the CLI, which finds the checkout from it; else (job start, the MCP
 * server, a caller naming another checkout) the checkout's root.
 * @param ws - The checkout.
 * @returns Where a relative path is taken from.
 */
function shellDirectory(ws: Workspace): string {
  const here = process.cwd()
  return here === ws.root || within(ws.root, here) ? here : ws.root
}

/**
 * A path as the shell names it, given back relative to the checkout when it lies in it, so a
 * worktree still finds one only another checkout's .tmp holds; else absolute. A user:// or res://
 * path is given back as it is.
 * @param ws - The checkout.
 * @param path - The path.
 * @returns A path as the shell names it, given back relative to the checkout when it lies in it.
 */
export function fromShell(ws: Workspace, path: string): string {
  if (!shellRelative(path)) return path
  const full = resolve(shellDirectory(ws), path)
  return within(ws.root, full) ? relative(ws.root, full) : full
}

/**
 * What a refusal adds after a path the shell gave: where the shell was, when that changed it.
 * @param ws - The checkout.
 * @param path - The path.
 * @returns What a refusal adds after a path the shell gave.
 */
export function shellNote(ws: Workspace, path: string): string {
  return fromShell(ws, path) === path ? '' : ` (given as ${path} in ${shellDirectory(ws)})`
}
