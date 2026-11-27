// The older tree compare-builds captures in: a scratch worktree of the commit, with the files the
// comparison copies into it (such as a scratch driver), put back and removed afterwards.
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { resolve } from 'node:path'

import { ToolError } from 'dev-runtime'

import { localPath, workspace } from '../core/context.ts'
import type { Context } from '../core/operations.ts'
import { scratchAdd, type ScratchTree } from './scratch-add.ts'
import { scratchRemove } from './worktrees.ts'

/** A file copied into the older tree, and what it held before, to put back afterwards. */
interface CopiedFile {
  readonly destination: string
  readonly before: Buffer | null
}

/** Copies each file into the tree, telling copied about each as it goes, so a failure undoes them. */
function copyComparisonInputs(
  ctx: Context,
  treePath: string,
  paths: readonly string[],
  copied: (file: CopiedFile) => void,
): void {
  for (const path of paths) {
    const source = localPath(ctx.ws, path, true)
    if (!statSync(source).isFile())
      throw new ToolError('INVALID_ARGUMENT', '--copy accepts files, not directories.')
    const destination = localPath(workspace(treePath), path)
    copied({
      destination,
      before: existsSync(destination) ? readFileSync(destination) : null,
    })
    mkdirSync(resolve(destination, '..'), { recursive: true })
    cpSync(source, destination)
  }
}

/** Puts back what each copied file held before, or deletes it, last copied first. */
function restoreCopies(copied: readonly CopiedFile[]): void {
  for (const item of copied.toReversed()) {
    if (item.before === null) rmSync(item.destination, { force: true })
    else writeFileSync(item.destination, item.before)
  }
}

/**
 * Runs `action` in a scratch worktree of `ref` holding copies of the files `copy` names; unless
 * `keep`, the copies are put back and a new worktree removed afterwards.
 *
 * @returns What `action` answers, and the worktree's path when it is kept (keep, or reused).
 */
export async function inOlderTree<T>(
  ctx: Context,
  input: Readonly<{ ref: string; copy: readonly string[]; keep: boolean }>,
  action: (tree: ScratchTree) => Promise<T>,
): Promise<{ result: T; worktree: string | null }> {
  const tree = await scratchAdd(ctx, input.ref)
  const copied: CopiedFile[] = []
  try {
    copyComparisonInputs(ctx, tree.path, input.copy, (file) => {
      copied.push(file)
    })
    const result = await action(tree)
    return { result, worktree: input.keep || tree.reused ? tree.path : null }
  } finally {
    if (!input.keep) {
      restoreCopies(copied)
      if (!tree.reused) await scratchRemove(ctx, tree.path)
    }
  }
}
