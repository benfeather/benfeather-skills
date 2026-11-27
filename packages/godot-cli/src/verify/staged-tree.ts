import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { alive, processIdentity, ToolError, type Workspace } from 'dev-runtime'

import { subfolderRefusal, workspace } from '../core/context.ts'
import { copyImportCache } from '../import/copy-import-cache.ts'
import { assertContained } from './assert-contained.ts'
import { buildStagedTree } from './build-staged-tree.ts'
import { copyPackages } from './copy-packages.ts'
import { indexEntries } from './index-entries.ts'
import { rehomePaths } from './rehome-paths.ts'

/** Removes a tree and its index copy, as far as it can: what stays, the next gate's sweep takes. */
function removeTree(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true })
    rmSync(`${dir}.index`, { force: true })
  } catch {
    // Cleanup must not hide the gate's own outcome; sweepTrees retries it.
  }
}

/** Removes the trees and index copies under `base` whose gate (`<pid>-<identity>-…`) has ended. */
function sweepTrees(base: string): void {
  if (!existsSync(base)) return
  for (const name of readdirSync(base)) {
    const [pid, identity] = name.split('-')
    if (!alive(Number(pid), identity)) removeTree(join(base, name.replace(/\.index$/u, '')))
  }
}

/** The error with the tree's paths in its message and details turned to the checkout's. */
function rehomedError(error: unknown, tree: string, root: string): unknown {
  if (!(error instanceof ToolError)) return error
  return new ToolError(
    error.code,
    error.message.replaceAll(tree, root),
    rehomePaths(error.details, tree, root),
    { cause: error, retryable: error.retryable },
  )
}

/**
 * Runs the action on a checkout of what the commit records, apart from the working tree: the tree
 * of the hook's index (buildStagedTree), its import cache seeded from the checkout's and its
 * installed packages copied privately (copyPackages), under the checkout's state (`staged-tree/`).
 * The working tree is never written, so an edit made during the run stays as it is. The action's
 * result and error name the checkout's paths, not the tree's, and the tree goes once it ends,
 * however it ends; one a killed gate left goes at the next gate.
 *
 * @throws ToolError PROJECT_IN_SUBFOLDER for a project in a subfolder of its repository (#321), and
 *   GIT_FAILED naming git's words and the fix when the tree can't be built.
 */
export async function onStagedTree(
  ws: Workspace,
  action: (tree: Workspace, object?: string) => Promise<unknown>,
): Promise<unknown> {
  if (ws.gitRoot === null) return action(ws)
  const refusal = subfolderRefusal(ws, 'verify --staged')
  if (refusal) throw refusal
  const base = join(ws.state, 'staged-tree')
  sweepTrees(base)
  mkdirSync(base, { recursive: true })
  const dir = mkdtempSync(join(base, `${process.pid}-${processIdentity(process.pid)}-`))
  try {
    const object = buildStagedTree(ws, dir)
    for (const { mode, path } of indexEntries(dir))
      if (mode === '120000') assertContained(dir, path)
    if (lstatSync(join(ws.root, '.godot'), { throwIfNoEntry: false })?.isDirectory() === true) {
      mkdirSync(join(dir, '.godot'), { recursive: true })
      copyImportCache(ws.root, dir)
    }
    copyPackages(ws.root, dir)
    return rehomePaths(
      await action({ ...workspace(dir), ownIndex: true, mainRoot: ws.mainRoot }, object),
      dir,
      ws.root,
    )
  } catch (error) {
    throw rehomedError(error, dir, ws.root)
  } finally {
    removeTree(dir)
  }
}
