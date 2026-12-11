import {
  constants,
  cpSync,
  existsSync,
  lstatSync,
  readdirSync,
  realpathSync,
  rmSync,
} from 'node:fs'
import { join, relative } from 'node:path'

import { ToolError } from '@benfeather-skills/engine-runtime'

import { isToolLink } from '../core/extensions.ts'
import { assertContained } from './assert-contained.ts'

/**
 * Checks links in the copied dependency tree, without walking their targets.
 * @param root - The root folder.
 * @param folder - The folder.
 */
function checkLinks(root: string, folder: string): void {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) checkLinks(root, path)
    if (entry.isSymbolicLink()) assertContained(root, relative(root, path))
  }
}

/**
 * Copies installed packages privately, keeping workspace links relative to the staged tree.
 * @param from - Where it starts.
 * @param to - Where it ends.
 */
export function copyPackages(from: string, to: string): void {
  const source = join(from, 'node_modules')
  const target = join(to, 'node_modules')
  if (!existsSync(source) || lstatSync(target, { throwIfNoEntry: false }) !== undefined) return
  if (process.platform === 'linux') {
    const copy = Bun.spawnSync(['cp', '-a', '--reflink=auto', '--', realpathSync(source), target])
    if (copy.exitCode !== 0)
      throw new ToolError(
        'PROCESS_FAILED',
        `Could not copy the installed packages: ${copy.stderr.toString().trim()}`,
      )
  } else {
    cpSync(realpathSync(source), target, {
      recursive: true,
      verbatimSymlinks: true,
      mode: constants.COPYFILE_FICLONE,
    })
  }
  // The extension loader recreates the godot-cli link when the staged profile requests it, so the
  // copied link goes whatever it names: after a rebuild it still names the old tool.
  const loaderLink = join(target, 'godot-cli')
  if (isToolLink(loaderLink)) rmSync(loaderLink, { recursive: true, force: true })
  checkLinks(to, target)
}
