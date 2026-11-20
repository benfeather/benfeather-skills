import { isBranch } from './is-branch.ts'
import { isNode } from './is-node.ts'
import type { Header } from './tscn-headers.ts'

/** The node headers that add a node (a typed node or an instance), rather than edit one. */
export const addedNodes = (all: readonly Header[]): readonly Header[] =>
  all.filter((header) => isNode(header) && (header.fields.has('type') || isBranch(header)))
