import { lstatSync, readlinkSync } from 'node:fs'
import { join, sep } from 'node:path'

import { ToolError } from '@benfeather-skills/engine-runtime'

const components = (path: string): string[] =>
  path
    .split(sep)
    .filter((part) => part !== '' && part !== '.')
    .toReversed()

function outside(path: string): ToolError {
  const fix =
    path.split(sep)[0] === 'node_modules'
      ? 'Reinstall the packages (bun install) or fix the link'
      : 'Fix the link, stage the change if it is tracked,'
  return new ToolError(
    'PATH_OUTSIDE_WORKSPACE',
    `The staged path ${path} follows a symlink outside the staged tree or loops. ${fix} and commit again.`,
    { path },
  )
}

/**
 * Locates the starting point and components of a symlink target within the staged tree.
 * @param root - The root folder.
 * @param target - The target.
 * @param path - The path.
 * @returns What it gives.
 */
function linkTarget(root: string, target: string, path: string) {
  if (!target.startsWith(sep)) return { absolute: false, parts: components(target) }
  if (target !== root && !target.startsWith(root + sep)) throw outside(path)
  return { absolute: true, parts: components(target.slice(root.length)) }
}

/**
 * Refuses a path that leaves the staged tree, including via dangling or chained symlinks.
 * @param root - The root folder.
 * @param path - The path.
 */
export function assertContained(root: string, path: string): void {
  const resolved: string[] = []
  const pending = components(path)
  let links = 0
  for (let part = pending.pop(); part !== undefined; part = pending.pop()) {
    if (part === '..') {
      if (resolved.pop() === undefined) throw outside(path)
      continue
    }
    const file = join(root, ...resolved, part)
    if (lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() !== true) {
      resolved.push(part)
      continue
    }
    if (++links > 40) throw outside(path)
    const target = linkTarget(root, readlinkSync(file), path)
    if (target.absolute) resolved.length = 0
    pending.push(...target.parts)
  }
}
