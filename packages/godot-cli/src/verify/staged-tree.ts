import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { join, relative } from 'node:path'

import { alive, processIdentity, type Workspace } from 'dev-runtime'

import { subfolderRefusal, workspace } from '../core/context.ts'
import { copyImportCache } from '../import/copy-import-cache.ts'
import { assertContained } from './assert-contained.ts'
import { buildStagedTree } from './build-staged-tree.ts'
import { carryTreeMtimes } from './carry-tree-mtimes.ts'
import { copyPackages } from './copy-packages.ts'
import { populateStagedSubmodules } from './populate-staged-submodules.ts'
import { rehomeStagedOutcome } from './rehome-staged-outcome.ts'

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
  action: (tree: Workspace, staged?: StagedTree) => Promise<unknown>,
): Promise<unknown> {
  if (ws.gitRoot === null) return action(ws)
  const refusal = subfolderRefusal(ws, 'verify --staged')
  if (refusal) throw refusal
  const base = join(ws.state, 'staged-tree')
  assertContained(ws.root, relative(ws.root, base))
  sweepTrees(base)
  mkdirSync(base, { recursive: true })
  const dir = mkdtempSync(join(base, `${process.pid}-${processIdentity(process.pid)}-`))
  try {
    return await rehomeStagedOutcome(dir, ws.root, () => {
      const object = buildStagedTree(ws, dir)
      populateStagedSubmodules(ws.root, dir)
      if (lstatSync(join(ws.root, '.godot'), { throwIfNoEntry: false })?.isDirectory() === true) {
        mkdirSync(join(dir, '.godot'), { recursive: true })
        copyImportCache(ws.root, dir)
      }
      copyPackages(ws.root, dir)
      let carried: Promise<void> | undefined
      const carryMtimes = () => (carried ??= carryTreeMtimes(ws, dir))
      const tree: Workspace = { ...workspace(dir), ownIndex: true, mainRoot: ws.mainRoot }
      return action(tree, { object, carryMtimes })
    })
  } finally {
    removeTree(dir)
  }
}
