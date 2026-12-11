import { copyFileSync, existsSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { cleanEnv, type Workspace, ownEnv } from '@benfeather-skills/engine-runtime'

import { type CheckoutTree, checkoutTree } from './checkout-tree.ts'
import { initStagedRepo } from './init-staged-repo.ts'
import { populateStagedSubmodules } from './populate-staged-submodules.ts'
import { stagedGit } from './staged-git.ts'

/**
 * The index the commit records: the hook's (GIT_INDEX_FILE, from the checkout's root), else git's
 * own.
 * @param ws - The checkout.
 * @param root - The root folder.
 * @returns The index the commit records.
 */
function commitIndex(ws: Workspace, root: string): string {
  const hook = ownEnv()['GIT_INDEX_FILE']
  if (hook !== undefined && hook !== '') return resolve(root, hook)
  return stagedGit(
    ws.root,
    ['rev-parse', '--path-format=absolute', '--git-path', 'index'],
    'Run `git status` to see what git complains of, fix that, and commit again.',
  )
}

/**
 * What the tree's HEAD names: the checkout's commit, or its unborn branch before the first.
 * @param ws - The checkout.
 * @returns What the tree's HEAD names.
 */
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

/**
 * Copies the checkout's MERGE_HEAD into the tree's git folder, so the tree reads as the same merge.
 * @param ws - The checkout.
 * @param gitFolder - The git folder.
 */
function copyMergeHead(ws: Workspace, gitFolder: string): void {
  const mergeHead = stagedGit(
    ws.root,
    ['rev-parse', '--path-format=absolute', '--git-path', 'MERGE_HEAD'],
    'Run `git status` to see what git complains of, fix that, and commit again.',
  )
  if (existsSync(mergeHead)) copyFileSync(mergeHead, join(gitFolder, 'MERGE_HEAD'))
}

/**
 * Builds a private checkout of the commit's index, its initialised submodules populated
 * (populateStagedSubmodules), and returns the tree it checked out; `settle` runs on its files
 * before its index records them (CheckoutTree).
 * @param ws - The checkout.
 * @param dir - The folder.
 * @param settle - The settle.
 * @returns The text.
 */
export function buildStagedTree(
  ws: Workspace,
  dir: string,
  settle: CheckoutTree['settle'],
): string {
  // onStagedTree builds a tree only for a project at its repository's root.
  const index = commitIndex(ws, ws.root)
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
    settle,
    fix: 'Fix what git reports: for an LFS object the store lacks, run `git lfs fetch` (godot-cli setup pulls them), then commit again.',
  })
  populateStagedSubmodules(ws.root, dir)
  return tree
}
