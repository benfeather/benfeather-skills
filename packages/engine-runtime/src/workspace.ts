// The checkout a tool works in, and what its files are.

import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { git } from './git.ts'

/**
 * A checkout: its root, the git checkout tracking it, its git directories, its copy in the main
 * checkout its worktrees share, and the tool's state folder in it (`.tmp/<tool>`), where jobs and
 * logs go.
 */
export interface Workspace {
  readonly root: string
  /**
   * The root of the git checkout that tracks this folder: `root` itself, or a folder holding it
   * when the project lies in a subfolder of its repository. Null when git doesn't track it.
   */
  readonly gitRoot: string | null
  readonly commonDir: string
  /** This workspace has its own index, independently of the hook that opened it. */
  readonly ownIndex?: true
  /** This folder's copy in the main checkout: `root` itself outside a worktree. */
  readonly mainRoot: string
  readonly isWorktree: boolean
  readonly state: string
}

/**
 * Whether `path` lies in a folder of git's, an engine's cache, a tool's state or a dependency
 * store: never source, whatever the checkout's gitignore says.
 * @param path - The path, relative to the checkout.
 * @returns Whether it is private.
 */
export function privatePath(path: string): boolean {
  return path
    .split('/')
    .some((part) => ['.git', '.godot', '.tmp', '.fallow', 'node_modules', '.direnv'].includes(part))
}

/**
 * The checkout's files, tracked and untracked but not ignored, under any of `prefixes`.
 * @param ws - The checkout.
 * @param prefixes - The paths to keep to, or none for all.
 * @returns The files.
 */
export function files(ws: Workspace, prefixes: readonly string[] = []): string[] {
  const ignored = privatePath
  const entries: string[] = []
  const scan = (dir: string) => {
    for (const entry of readdirSync(join(ws.root, dir), { withFileTypes: true })) {
      const path = dir ? `${dir}/${entry.name}` : entry.name
      if (ignored(path)) continue
      if (entry.isDirectory()) scan(path)
      else entries.push(path)
    }
  }
  if (ws.gitRoot === null) scan('')
  return [
    ...new Set(
      ws.gitRoot === null
        ? entries
        : git(ws.root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']).split(
            '\0',
          ),
    ),
  ]
    .filter(
      (p) =>
        p !== '' &&
        !ignored(p) &&
        existsSync(join(ws.root, p)) &&
        (prefixes.length === 0 || prefixes.some((prefix) => p.startsWith(prefix))),
    )
    .toSorted()
}
