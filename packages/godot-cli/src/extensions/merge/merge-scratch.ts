import { cpSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'

import { git, type Workspace } from 'dev-runtime'

import { generatedFolders } from '../../setup/checkout.ts'

/** Scratch merge kept from a landed worktree: each path, as the worktree named it, and where. */
export interface KeptScratch {
  readonly keptIn: string
  readonly paths: readonly string[]
}

const under = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`)

/**
 * The files git ignores in the worktree that nothing rebuilds: all but the generated folders and
 * godot-dev's state (its jobs, which merge adopts, its locks and logs). A folder git ignores whole
 * is one path, unless a skipped folder sits in it, and no path lies inside another, so each moves
 * once.
 */
function scratchPaths(ws: Workspace): string[] {
  const skip = [...generatedFolders, relative(ws.root, ws.state)]
  const listed = git(ws.root, [
    'ls-files',
    '-z',
    '--others',
    '--ignored',
    '--exclude-standard',
    '--directory',
  ])
  const found: string[] = []
  const visit = (path: string): void => {
    if (skip.some((s) => under(path, s))) return
    // A folder git ignores whole: each entry in it is ignored too.
    if (skip.some((s) => under(s, path)))
      for (const entry of readdirSync(join(ws.root, path))) visit(`${path}/${entry}`)
    else found.push(path)
  }
  for (const entry of listed.split('\0')) if (entry !== '') visit(entry.replace(/\/$/u, ''))
  // A folder that ignores itself (a .gitignore of * in it, as ruff's cache has) is listed with each
  // entry in it too.
  return [...new Set(found)].filter((path) => !found.some((f) => f !== path && under(path, f)))
}

/** Moves `from` to `to`, copying where a rename can't (another filesystem, a folder there already). */
function move(from: string, to: string): void {
  mkdirSync(dirname(to), { recursive: true })
  try {
    renameSync(from, to)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? ''
    if (!['EXDEV', 'ENOTEMPTY', 'EEXIST'].includes(code)) throw error
    cpSync(from, to, { recursive: true, force: true })
    rmSync(from, { recursive: true, force: true })
  }
}

/**
 * Moves the worktree's scratch (scratchPaths) into `folder`, each at its path in the worktree, so a
 * worker's ignored patches and probes outlive the worktree; null when it holds none.
 */
export function keepScratch(ws: Workspace, folder: string): KeptScratch | null {
  const paths = scratchPaths(ws)
  if (paths.length === 0) return null
  for (const path of paths) move(join(ws.root, path), join(folder, path))
  return { keptIn: folder, paths }
}
