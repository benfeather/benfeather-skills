import { ToolError } from 'dev-runtime'

import { isNode } from './is-node.ts'
import { nodePath } from './node-path.ts'
import type { Header } from './tscn-headers.ts'
import type { Token } from './tscn-tokens.ts'

/** An instanced node's tag, with the ExtResource reference it instances and that reference's id. */
export type InstanceNode = {
  readonly node: Header
  readonly reference: Token
  readonly oldId: string
}

/**
 * The instanced node at the path below the root.
 *
 * @throws ToolError NOT_FOUND when the scene has no such node, NOT_INSTANCE when it isn't one.
 */
export function instanceNode(all: readonly Header[], path: string): InstanceNode {
  const node = all.find((header) => isNode(header) && nodePath(header) === path)
  if (node === undefined) throw new ToolError('NOT_FOUND', 'The scene has no node ' + path + '.')
  const reference = node.fields.get('instance')
  if (reference === undefined || reference.id === null || path === '.')
    throw new ToolError('NOT_INSTANCE', path + ' is not an instanced node below the root.')
  return { node, reference, oldId: reference.id }
}
