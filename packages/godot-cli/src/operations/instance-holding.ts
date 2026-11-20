import { addedNodes } from './added-nodes.ts'
import { isBranch } from './is-branch.ts'
import { isUnder } from './is-under.ts'
import { nodePath } from './node-path.ts'
import type { Header } from './tscn-headers.ts'

/** The added instance whose subtree holds the path, the last one when instances nest. */
export function instanceHolding(all: readonly Header[], path: string): Header | undefined {
  return addedNodes(all).findLast(
    (tag) => isBranch(tag) && (nodePath(tag) === '.' || isUnder(path, nodePath(tag))),
  )
}
