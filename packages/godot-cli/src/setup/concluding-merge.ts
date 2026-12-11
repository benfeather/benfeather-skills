import { existsSync } from 'node:fs'

import { ownEnv, type Workspace } from '@benfeather-skills/engine-runtime'

import { gitPath } from '../core/context.ts'

/**
 * The variable the pre-merge-commit hook sets for the gate: git runs that hook before it writes
 * MERGE_HEAD, so the hook itself is what says a merge is concluding.
 */
export const concludingMergeVariable = 'GODOT_CLI_CONCLUDING_MERGE'

/**
 * Whether the checkout is concluding a merge: git keeps MERGE_HEAD until the merge's commit, and
 * the pre-merge-commit hook sets {@link concludingMergeVariable} for a merge that commits at once.
 * @param ws - The checkout.
 * @returns Whether the checkout is concluding a merge.
 */
export function concludingMerge(ws: Workspace): boolean {
  if (ownEnv()[concludingMergeVariable] === '1') return true
  return ws.gitRoot !== null && existsSync(gitPath(ws.root, 'MERGE_HEAD'))
}
