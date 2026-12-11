import { lstatSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { git, type Workspace } from '@benfeather-skills/engine-runtime'

import { workspace } from '../core/context.ts'
import { classCacheDrift } from './class-cache.ts'
import { copyImportCache } from './copy-import-cache.ts'
import { importCachePaths } from './import-cache-paths.ts'
import { importReadiness, recordCacheOrigin } from './state.ts'

/**
 * Whether the checkout has no Godot cache or only an empty directory.
 * @param root - The root folder.
 * @returns Whether the checkout has no Godot cache or only an empty directory.
 */
export function emptyImportCache(root: string): boolean {
  const cache = join(root, '.godot')
  const stat = lstatSync(cache, { throwIfNoEntry: false })
  return stat === undefined || (stat.isDirectory() && readdirSync(cache).length === 0)
}

function sameCommitWorktrees(ws: Workspace): string[] {
  const trees = git(ws.root, ['worktree', 'list', '--porcelain', '-z'])
    .split('\0\0')
    .map((record) => {
      const [path, head] = record.split('\0')
      return { root: path?.slice('worktree '.length), head }
    })
  const head = trees.find((tree) => tree.root === ws.root)?.head
  if (head?.startsWith('HEAD ') !== true) return []
  return trees.flatMap((tree) =>
    tree.root !== undefined && tree.root !== ws.root && tree.head === head ? [tree.root] : [],
  )
}

function completeCache(root: string): boolean {
  if (
    lstatSync(join(root, importCachePaths.directory), { throwIfNoEntry: false })?.isDirectory() !==
    true
  )
    return false
  if (
    !importCachePaths.files.every(
      (file) => lstatSync(join(root, file), { throwIfNoEntry: false })?.isFile() === true,
    )
  )
    return false
  const source = workspace(root)
  return (
    source.gitRoot !== null && importReadiness(source).ready && classCacheDrift(source) === null
  )
}

/**
 * Seeds a private import project from a complete same-commit worktree. The normal import publishes
 * the result to the checkout only after Godot validates it.
 * @param ws - The checkout.
 * @param project - The project.
 * @returns The text, or none.
 */
export function seedImportCache(ws: Workspace, project: string): string | undefined {
  // A project in a subfolder of its repository is never seeded: godot-cli doesn't support one yet.
  if (ws.gitRoot !== ws.root) return undefined
  for (const root of sameCommitWorktrees(ws)) {
    try {
      if (!completeCache(root)) continue
      copyImportCache(root, project)
      // Its times are the seed's, which show nothing of this checkout's sources (staleImports).
      recordCacheOrigin(project, root)
      return root
    } catch {
      // A cache setup can't read, as one whose worktree is removed while setup reads it, seeds
      // nothing: the import runs cold instead.
      rmSync(join(project, '.godot'), { recursive: true, force: true })
    }
  }
  return undefined
}
