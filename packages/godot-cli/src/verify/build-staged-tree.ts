import { copyFileSync, existsSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { cleanEnv, type Workspace } from 'dev-runtime'

import { carryTreeMtimes } from './carry-tree-mtimes.ts'
import { checkoutTree } from './checkout-tree.ts'
import { initStagedRepo } from './init-staged-repo.ts'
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

/** What a staged gate's action learns of its tree besides its workspace. */
export type StagedTree = Readonly<{
  /** The git tree the commit records. */
  object: string
  /**
   * Gives the tree's files their checkout copies' times where proven the same bytes
   * (carryTreeMtimes), so the seeded import cache skips them: once, on the first call, which a step
   * that runs Godot awaits first.
   */
  carryMtimes: () => Promise<void>
}>

/**
 * Builds a private checkout of the commit's index and returns the tree it checked out, with the
 * carry of the checkout's times onto it, left for a Godot step to ask for.
 */
export function buildStagedTree(ws: Workspace, dir: string): StagedTree {
  const index = commitIndex(ws, ws.gitRoot ?? ws.root)
  const gitFolder = initStagedRepo(ws.root, dir)
  const setupFix =
    'Check the repository and that there is room for a temporary checkout, then commit again.'
  writeFileSync(join(gitFolder, 'HEAD'), headOf(ws))
  copyMergeHead(ws, gitFolder)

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
    { env: { GIT_INDEX_FILE: copy } },
  )
  checkoutTree({
    source: ws.root,
    common: ws.commonDir,
    target: dir,
    tree,
    fix: 'Fix what git reports: for an LFS object the store lacks, run `git lfs fetch` (godot-dev setup pulls them), then commit again.',
  })
  let carried: Promise<void> | undefined
  return { object: tree, carryMtimes: () => (carried ??= carryTreeMtimes(ws, dir)) }
}
