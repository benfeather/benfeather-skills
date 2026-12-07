import { existsSync } from 'node:fs'

import type { Workspace } from '@benfeather-skills/engine-runtime'

import { gitPath } from '../core/context.ts'

/**
 * The variable the pre-merge-commit hook sets for the gate: git runs that hook before it writes
 * MERGE_HEAD, so the hook itself is what says a merge is concluding.
 */
export const concludingMergeVariable = 'GODOT_DEV_CONCLUDING_MERGE'

/**
 * Whether the checkout is concluding a merge: git keeps MERGE_HEAD until the merge's commit, and
 * the pre-merge-commit hook sets {@link concludingMergeVariable} for a merge that commits at once.
 */
export function concludingMerge(ws: Workspace): boolean {
  if (process.env[concludingMergeVariable] === '1') return true
  if (ws.gitRoot === null) return false
  try {
    return existsSync(gitPath(ws.root, 'MERGE_HEAD'))
  } catch {
    return false
  }
}
