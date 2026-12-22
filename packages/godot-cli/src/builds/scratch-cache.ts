// A scratch worktree's import cache: the checkout's, still current for every file the two share.
import { constants, cpSync, existsSync, lstatSync, utimesSync } from 'node:fs'
import { join } from 'node:path'

import { git } from '@benfeather-skills/engine-runtime'

import type { Context } from '../core/operations.ts'
import { importProject } from '../engine/godot.ts'
import { importCacheDrift } from '../import/state.ts'

const paths = (root: string, args: readonly string[]) => git(root, args).split('\0').filter(Boolean)

/**
 * Gives each file the checkout holds as the commit does the time it has there. Godot trusts its
 * cache's record of a file whose time still matches, and reads every other file again.
 * @param from - The checkout.
 * @param to - The scratch worktree.
 * @param sha - The commit it holds.
 * @returns Whether the checkout holds the commit's files and no others.
 */
function keepTimes(from: string, to: string, sha: string): boolean {
  const changed = new Set([
    ...paths(from, ['diff', '--name-only', '--no-renames', '-z', sha]),
    ...paths(from, ['ls-files', '--others', '--exclude-standard', '-z']),
  ])
  for (const path of paths(to, ['ls-files', '-z'])) {
    if (changed.has(path)) continue
    const there = lstatSync(join(from, path), { throwIfNoEntry: false })
    const here = lstatSync(join(to, path), { throwIfNoEntry: false })
    if (there?.isFile() === true && here?.isFile() === true && there.size === here.size)
      utimesSync(join(to, path), there.atime, there.mtime)
  }
  return changed.size === 0
}

/**
 * Imports a scratch worktree from the checkout's import cache. A worktree of what the checkout
 * holds needs no engine for it when that cache is current.
 * @param ctx - The operation's context, in the checkout.
 * @param nested - The same in the worktree.
 * @param sha - The commit the worktree holds.
 * @returns Once it is imported.
 */
export async function importScratch(ctx: Context, nested: Context, sha: string): Promise<void> {
  const [from, to] = [ctx.ws.root, nested.ws.root]
  let current = false
  if (existsSync(join(from, '.godot'))) {
    const same = keepTimes(from, to, sha)
    cpSync(join(from, '.godot'), join(to, '.godot'), {
      recursive: true,
      mode: constants.COPYFILE_FICLONE,
      preserveTimestamps: true,
    })
    const drift = same ? importCacheDrift(nested.ws) : undefined
    current = drift?.classDrift === null && drift.assets.length === 0
  }
  if (!current) await importProject(nested)
}
