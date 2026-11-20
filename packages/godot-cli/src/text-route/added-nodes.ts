import type { Header } from '../tscn/headers.ts'
import { isBranch } from '../tscn/is-branch.ts'
import { isNode } from '../tscn/is-node.ts'

/** The node headers that add a node (a typed node or an instance), rather than edit one. */
export const addedNodes = (all: readonly Header[]): readonly Header[] =>
  all.filter((header) => isNode(header) && (header.fields.has('type') || isBranch(header)))
