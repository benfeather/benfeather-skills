import type { Header } from '../tscn/headers.ts'
import { isBranch } from '../tscn/is-branch.ts'
import { isUnder } from '../tscn/is-under.ts'
import { nodePath } from '../tscn/node-path.ts'
import { addedNodes } from './added-nodes.ts'

/** The added instance whose subtree holds the path, the last one when instances nest. */
export function instanceHolding(all: readonly Header[], path: string): Header | undefined {
  return addedNodes(all).findLast(
    (tag) => isBranch(tag) && (nodePath(tag) === '.' || isUnder(path, nodePath(tag))),
  )
}
