import { lstatSync, readlinkSync } from 'node:fs'
import { join, sep } from 'node:path'

import { ToolError } from 'dev-runtime'

/** Refuses a path that leaves the staged tree, including via dangling or chained symlinks. */
export function assertContained(root: string, path: string): void {
  const resolved: string[] = []
  let pending = path.split(sep)
  let links = 0
  const refuse = () =>
    new ToolError(
      'PATH_OUTSIDE_WORKSPACE',
      `The staged path ${path} follows a symlink outside the staged tree or loops. Fix the link, stage the change if it is tracked, and commit again.`,
      { path },
    )
  while (pending.length > 0) {
    const part = pending.shift()
    if (part === undefined || part === '' || part === '.') continue
    if (part === '..') {
      if (resolved.pop() === undefined) throw refuse()
      continue
    }
    const file = join(root, ...resolved, part)
    if (lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() !== true) {
      resolved.push(part)
      continue
    }
    if (++links > 40) throw refuse()
    const target = readlinkSync(file)
    if (!target.startsWith(sep)) {
      pending = [...target.split(sep), ...pending]
      continue
    }
    if (target !== root && !target.startsWith(root + sep)) throw refuse()
    resolved.length = 0
    pending = [...target.slice(root.length).split(sep), ...pending]
  }
}
