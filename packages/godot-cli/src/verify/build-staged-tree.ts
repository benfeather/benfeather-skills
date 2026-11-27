import { copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { cleanEnv, type Workspace } from 'dev-runtime'

import { seedLfs } from './seed-lfs.ts'
import { stagedGit } from './staged-git.ts'

/**
 * The index the commit records: the hook's (GIT_INDEX_FILE, from the checkout's root), else git's
 * own.
 */
function commitIndex(ws: Workspace, root: string): string {
  const hook = process.env['GIT_INDEX_FILE']
  if (hook !== undefined && hook !== '') return resolve(root, hook)
  return stagedGit(
    ws.root,
    ['rev-parse', '--path-format=absolute', '--git-path', 'index'],
    'Run `git status` to see what git complains of, fix that, and commit again.',
  )
}

/** What the tree's HEAD names: the checkout's commit, or its unborn branch before the first. */
function headOf(ws: Workspace): string {
  const head = Bun.spawnSync(['git', 'rev-parse', '--verify', '--quiet', 'HEAD'], {
    cwd: ws.root,
    env: cleanEnv(),
    stdout: 'pipe',
  })
  if (head.exitCode === 0) return head.stdout.toString()
  const branch = stagedGit(
    ws.root,
    ['symbolic-ref', 'HEAD'],
    'Check out a branch or a commit, then commit again.',
  )
  return `ref: ${branch}\n`
}

/** Copies the checkout's MERGE_HEAD into the tree's git folder, so the tree reads as the same merge. */
function copyMergeHead(ws: Workspace, gitFolder: string): void {
  const mergeHead = stagedGit(
    ws.root,
    ['rev-parse', '--path-format=absolute', '--git-path', 'MERGE_HEAD'],
    'Run `git status` to see what git complains of, fix that, and commit again.',
  )
  if (existsSync(mergeHead)) copyFileSync(mergeHead, join(gitFolder, 'MERGE_HEAD'))
}

/** Builds a private checkout of the commit's index and returns the tree it checked out. */
export function buildStagedTree(ws: Workspace, dir: string): string {
  const index = commitIndex(ws, ws.gitRoot ?? ws.root)
  const gitFolder = join(dir, '.git')
  const setupFix =
    'Check the repository and that there is room for a temporary checkout, then commit again.'
  const format = stagedGit(ws.root, ['rev-parse', '--show-object-format'], setupFix)
  stagedGit(dir, ['init', '--quiet', '--template=', `--object-format=${format}`], setupFix)
  mkdirSync(join(gitFolder, 'objects/info'), { recursive: true })
  writeFileSync(join(gitFolder, 'objects/info/alternates'), `${join(ws.commonDir, 'objects')}\n`)
  writeFileSync(join(gitFolder, 'HEAD'), headOf(ws))
  copyMergeHead(ws, gitFolder)
  stagedGit(dir, ['config', 'submodule.recurse', 'false'], setupFix)

  // Both the index's cache tree and any new tree objects must be written privately.
  const copy = join(gitFolder, 'staged-index')
  if (existsSync(index)) {
    copyFileSync(index, copy)
    const original = stagedGit(ws.root, ['rev-parse', '--absolute-git-dir'], setupFix)
    for (const name of readdirSync(original).filter((file) =>
      /^sharedindex\.[a-f0-9]+$/u.test(file),
    ))
      copyFileSync(join(original, name), join(gitFolder, name))
  }
  const tree = stagedGit(
    dir,
    ['write-tree'],
    'Resolve each path git names (an unmerged one wants its conflict resolved, then `git add`), and commit again.',
    { GIT_INDEX_FILE: copy },
  )
  seedLfs(ws.root, ws.commonDir, dir, tree)
  stagedGit(
    dir,
    ['read-tree', '--reset', '-u', tree],
    'Fix what git reports: for an LFS object the store lacks, run `git lfs fetch` (godot-dev setup pulls them), then commit again.',
  )
  return tree
}
