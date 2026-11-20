import { readFileSync, writeFileSync } from 'node:fs'

import type { Workspace } from 'dev-runtime'

import { localPath } from '../core/context.ts'
import { rewrapComments } from './rewrap.ts'

/**
 * Rewraps the long comments in the scripts at paths, or with `check` leaves them alone: either way
 * returns the paths whose text the rewrap changes, so a check fails on what format would rewrite.
 */
export function rewrapFiles(ws: Workspace, paths: readonly string[], check: boolean): string[] {
  const changed: string[] = []
  for (const path of paths) {
    const full = localPath(ws, path, true)
    const text = readFileSync(full, 'utf8')
    const wrapped = rewrapComments(text)
    if (wrapped === text) continue
    changed.push(path)
    if (!check) writeFileSync(full, wrapped)
  }
  return changed
}
