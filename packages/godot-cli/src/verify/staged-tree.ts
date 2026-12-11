import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { join, relative } from 'node:path'

import { alive, processIdentity, type Workspace } from '@benfeather-skills/engine-runtime'

import { subfolderRefusal, workspace } from '../core/context.ts'
import type { Context } from '../core/operations.ts'
import { assertContained } from './assert-contained.ts'
import { buildStagedTree } from './build-staged-tree.ts'
import { copyPackages } from './copy-packages.ts'
import { rehomeStagedOutcome } from './rehome-staged-outcome.ts'
import { type CacheTurn, stagedCacheTurn } from './staged-cache.ts'

/**
 * Removes a tree and its index copy, as far as it can: what stays, the next gate's sweep takes.
 * @param dir - The folder.
 */
function removeTree(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true })
    rmSync(`${dir}.index`, { force: true })
  } catch {
    // Cleanup must not hide the gate's own outcome; sweepTrees retries it.
  }
}

/**
 * Removes the trees and index copies under `base` whose gate (`<pid>-<identity>-…`) has ended.
 * @param base - The base.
 */
function sweepTrees(base: string): void {
  if (!existsSync(base)) return
  for (const name of readdirSync(base)) {
    const [pid, identity] = name.split('-')
    if (!alive(Number(pid), identity)) removeTree(join(base, name.replace(/\.index$/u, '')))
  }
}

/**
 * Runs the action on a checkout of what the commit records, apart from the working tree: the tree
 * of the hook's index (buildStagedTree), its import cache the staged cache the last gate published
 * (staged-cache.ts) or else seeded from the checkout's, its files' times derived from their content
 * (content-time.ts), and its installed packages copied privately (copyPackages), under the
 * checkout's state (`staged-tree/`). The working tree is never written, so an edit made during the
 * run stays as it is. The action gets the tree and its snapshot, and its result and error name the
 * checkout's paths, not the tree's. Once it ends, however it ends, the tree's import cache is
 * published as the staged cache, unless the action dropped it (Context's `snapshot`), and the tree
 * goes; one a killed gate left goes at the next gate.
 *
 * @param ws - The checkout.
 * @param action - The action.
 * @returns What it gives.
 * @throws ToolError PROJECT_IN_SUBFOLDER for a project in a subfolder of its repository (out of
 *   scope; see AGENTS.md), and GIT_FAILED naming git's words and the fix when the tree can't be
 *   built.
 */
export async function onStagedTree(
  ws: Workspace,
  action: (tree: Workspace, snapshot?: Context['snapshot']) => Promise<unknown>,
): Promise<unknown> {
  if (ws.gitRoot === null) return action(ws)
  const refusal = subfolderRefusal(ws, 'verify --staged')
  if (refusal) throw refusal
  const base = join(ws.state, 'staged-tree')
  assertContained(ws.root, relative(ws.root, base))
  sweepTrees(base)
  mkdirSync(base, { recursive: true })
  const dir = mkdtempSync(join(base, `${process.pid}-${processIdentity(process.pid)}-`))
  let turn: CacheTurn | undefined
  try {
    return await rehomeStagedOutcome(dir, ws.root, () => {
      const cache = (turn = stagedCacheTurn(ws, dir))
      const object = buildStagedTree(ws, dir, cache.settle)
      // After the build checked the tree's links, so the cache goes through none that leaves it.
      cache.place()
      copyPackages(ws.root, dir)
      const tree: Workspace = { ...workspace(dir), ownIndex: true, mainRoot: ws.mainRoot }
      const { dropCache } = cache
      return action(tree, { source: ws, object, vouched: cache.vouched(), dropCache })
    })
  } finally {
    turn?.end()
    removeTree(dir)
  }
}
