import { existsSync, lstatSync, realpathSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'

import { assertContained } from './assert-contained.ts'
import { checkoutTree } from './checkout-tree.ts'
import { indexEntries } from './index-entries.ts'
import { initStagedRepo } from './init-staged-repo.ts'
import { stagedGit } from './staged-git.ts'

/**
 * Populates a gitlink from a local checkout's object store at the commit the index pins.
 * @param source - The source.
 * @param target - The target.
 * @param object - The object.
 * @param path - The path.
 */
function checkoutPinned(source: string, target: string, object: string, path: string): void {
  const fix = `Run \`git submodule update --init --recursive\` to make the pinned commit for ${path} available, then commit again.`
  const common = stagedGit(source, ['rev-parse', '--path-format=absolute', '--git-common-dir'], fix)
  const gitFolder = initStagedRepo(source, target)
  stagedGit(target, ['rev-parse', '--verify', `${object}^{commit}`], fix)
  writeFileSync(join(gitFolder, 'HEAD'), `${object}\n`)
  // A submodule's files keep the times their checkout gave them, which Godot's cache never records,
  // so Godot md5-checks each.
  checkoutTree({ source, common, target, tree: object, fix, settle: () => {} })
}

/**
 * Walks each snapshot repository, checking its links and materialising initialised submodules.
 * @param source - The source.
 * @param target - The target.
 * @param root - The root folder.
 */
function populate(source: string, target: string, root: string): void {
  for (const { mode, object, path } of indexEntries(target)) {
    const dest = join(target, path)
    const named = relative(root, dest)
    if (mode === '120000') assertContained(root, named)
    if (mode !== '160000') continue
    const original = join(source, path)
    if (!existsSync(join(original, '.git'))) continue
    // A submodule substituted with a live symlink is no longer checked out at this path.
    if (lstatSync(original).isSymbolicLink() || realpathSync(original) !== original) continue
    checkoutPinned(original, dest, object, named)
    populate(original, dest, root)
  }
}

/**
 * Makes initialised submodules available in the snapshot and validates all tracked symlinks.
 * @param source - The source.
 * @param target - The target.
 */
export function populateStagedSubmodules(source: string, target: string): void {
  populate(source, target, target)
}
