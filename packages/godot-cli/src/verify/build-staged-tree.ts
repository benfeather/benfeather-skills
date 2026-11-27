import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { cleanEnv, ToolError, type Workspace } from 'dev-runtime'

/**
 * Git's trimmed output for `args` in `cwd`, with `env` added to its clean environment.
 *
 * @throws ToolError GIT_FAILED naming git's own words and `fix`.
 */
function gitStep(
  cwd: string,
  args: readonly string[],
  fix: string,
  env: Readonly<Record<string, string>> = {},
): string {
  const proc = Bun.spawnSync(['git', ...args], {
    cwd,
    // cleanEnv drops git's index variable, so the one given goes on after it.
    env: { ...cleanEnv(), ...env },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  if (proc.exitCode !== 0)
    throw new ToolError(
      'GIT_FAILED',
      `The gate could not build the staged tree it judges: git ${args.join(' ')} says ${proc.stderr.toString().trim() || 'nothing'}. ${fix} The working tree was not touched.`,
      { args, exitCode: proc.exitCode },
    )
  return proc.stdout.toString().trim()
}

/**
 * The index the commit records: the hook's (GIT_INDEX_FILE, from the checkout's root), else git's
 * own.
 */
function commitIndex(ws: Workspace, root: string): string {
  const hook = process.env['GIT_INDEX_FILE']
  if (hook !== undefined && hook !== '') return resolve(root, hook)
  return gitStep(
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
  const branch = gitStep(
    ws.root,
    ['symbolic-ref', 'HEAD'],
    'Check out a branch or a commit, then commit again.',
  )
  return `ref: ${branch}\n`
}

/** Copies the checkout's MERGE_HEAD into the tree's git folder, so the tree reads as the same merge. */
function copyMergeHead(ws: Workspace, gitFolder: string): void {
  const mergeHead = gitStep(
    ws.root,
    ['rev-parse', '--path-format=absolute', '--git-path', 'MERGE_HEAD'],
    'Run `git status` to see what git complains of, fix that, and commit again.',
  )
  if (existsSync(mergeHead)) copyFileSync(mergeHead, join(gitFolder, 'MERGE_HEAD'))
}

/**
 * Builds at `dir` (a new folder) a checkout of what the commit records: the tree of the hook's
 * index (GIT_INDEX_FILE, so a partial commit's), checked out as git checks out, LFS files smudged.
 * Its own git folder shares the repository's objects and refs (`commondir`), with HEAD at the
 * checkout's commit, its own index of that tree, and the checkout's MERGE_HEAD. It reads the
 * checkout's index from a copy and writes nothing in the checkout: its files, its index and its git
 * folder's state stay as they were.
 *
 * @param ws - The checkout, at its repository's root.
 * @param dir - An empty folder for the tree; `${dir}.index` holds the index's copy.
 * @throws ToolError GIT_FAILED naming git's words and the fix, when git can't read the index (an
 *   unmerged path) or check its tree out (an LFS object missing from the store).
 */
export function buildStagedTree(ws: Workspace, dir: string): void {
  const root = ws.gitRoot ?? ws.root
  const index = commitIndex(ws, root)
  const copy = `${dir}.index`
  // Without an index file git reads an empty index, as the checkout's git does before any add.
  if (existsSync(index)) copyFileSync(index, copy)
  // write-tree may write its cache back to the index it reads: let it be the copy.
  const tree = gitStep(
    ws.root,
    ['write-tree'],
    'Resolve each path git names (an unmerged one wants its conflict resolved, then `git add`), and commit again.',
    { GIT_INDEX_FILE: copy },
  )
  const gitFolder = join(dir, '.git')
  mkdirSync(gitFolder, { recursive: true })
  writeFileSync(join(gitFolder, 'commondir'), `${ws.commonDir}\n`)
  writeFileSync(join(gitFolder, 'HEAD'), headOf(ws))
  copyMergeHead(ws, gitFolder)
  gitStep(
    dir,
    ['read-tree', '--reset', '-u', tree],
    'Fix what git reports: for an LFS object the store lacks, run `git lfs fetch` (godot-dev setup pulls them), then commit again.',
  )
}
