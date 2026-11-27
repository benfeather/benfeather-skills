import { constants, cpSync, lstatSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { git, type Workspace } from 'dev-runtime'

import { projectFolder, workspace } from '../core/context.ts'
import { classCacheDrift } from './class-cache.ts'
import { fileIndexPath, importReadiness } from './state.ts'

const importedDirectory = '.godot/imported'
const cacheFiles = [fileIndexPath, '.godot/global_script_class_cache.cfg', '.godot/uid_cache.bin']

/** Whether the checkout has no Godot cache or only an empty directory. */
export function emptyImportCache(root: string): boolean {
  const cache = join(root, '.godot')
  const stat = lstatSync(cache, { throwIfNoEntry: false })
  return stat === undefined || (stat.isDirectory() && readdirSync(cache).length === 0)
}

/** The project's copy in each other checkout at this one's commit. */
function sameCommitWorktrees(ws: Workspace, gitRoot: string): string[] {
  const trees = git(ws.root, ['worktree', 'list', '--porcelain', '-z'])
    .split('\0\0')
    .map((record) => {
      const [path, head] = record.split('\0')
      return { root: path?.slice('worktree '.length), head }
    })
  const head = trees.find((tree) => tree.root === gitRoot)?.head
  if (head?.startsWith('HEAD ') !== true) return []
  return trees.flatMap((tree) =>
    tree.root !== undefined && tree.root !== gitRoot && tree.head === head
      ? [join(tree.root, projectFolder(ws))]
      : [],
  )
}

function completeCache(root: string): boolean {
  if (lstatSync(join(root, importedDirectory), { throwIfNoEntry: false })?.isDirectory() !== true)
    return false
  if (
    !cacheFiles.every(
      (file) => lstatSync(join(root, file), { throwIfNoEntry: false })?.isFile() === true,
    )
  )
    return false
  const source = workspace(root)
  return (
    source.gitRoot !== null && importReadiness(source).ready && classCacheDrift(source) === null
  )
}

function copyCache(root: string, project: string): void {
  for (const path of [importedDirectory, ...cacheFiles]) {
    const target = join(project, path)
    mkdirSync(dirname(target), { recursive: true })
    cpSync(join(root, path), target, {
      recursive: true,
      mode: constants.COPYFILE_FICLONE,
      preserveTimestamps: true,
      filter: (file) => !lstatSync(file).isSymbolicLink(),
    })
  }
}

/**
 * Seeds a private import project from a complete same-commit worktree's copy of the project. The
 * normal import publishes the result to the checkout only after Godot validates it.
 */
export function seedImportCache(ws: Workspace, project: string): string | undefined {
  if (ws.gitRoot === null) return undefined
  for (const root of sameCommitWorktrees(ws, ws.gitRoot)) {
    try {
      if (!completeCache(root)) continue
      copyCache(root, project)
      return root
    } catch (error) {
      // Another worktree may be removed while setup reads it.
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
      rmSync(join(project, '.godot'), { recursive: true, force: true })
    }
  }
  return undefined
}
