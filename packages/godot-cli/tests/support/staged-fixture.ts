import { lstatSync, readFileSync, readlinkSync } from 'node:fs'
import { join } from 'node:path'

import type { Workspace } from '@benfeather-skills/engine-runtime'

import type { Context } from '../../src/core/operations.ts'
import { onStagedTree } from '../../src/verify/staged-tree.ts'

/**
 * The staged gate's tree and its snapshot as `look` sees them, from inside the run, as it saw them:
 * not rehomed onto the checkout's paths, as the run's own result is.
 * @param ws - The checkout.
 * @param look - The look.
 * @returns The staged gate's tree and its snapshot as `look` sees them, from inside the run.
 */
export async function seen<T>(
  ws: Workspace,
  look: (tree: Workspace, snapshot?: Context['snapshot']) => T,
): Promise<T> {
  const { promise, resolve } = Promise.withResolvers<T>()
  await onStagedTree(ws, (tree, snapshot) => {
    resolve(look(tree, snapshot))
    return Promise.resolve()
  })
  return promise
}

/**
 * What a path holds in a tree: its text, its link's target, or null when it is absent.
 * @param tree - The tree.
 * @param path - The path.
 * @returns What a path holds in a tree.
 */
export function held(tree: Workspace, path: string): string | null {
  const full = join(tree.root, path)
  const stat = lstatSync(full, { throwIfNoEntry: false })
  if (stat === undefined) return null
  if (stat.isSymbolicLink()) return `-> ${readlinkSync(full)}`
  return stat.isDirectory() ? 'dir' : readFileSync(full, 'utf8')
}
