import { headerField } from '../tscn/header-field.ts'
import type { Header } from '../tscn/headers.ts'
import { isNode } from '../tscn/is-node.ts'
import { isUnder } from '../tscn/is-under.ts'
import { nodePath } from '../tscn/node-path.ts'
import { addedNodes } from './added-nodes.ts'

/** The paths, relative to the node at `path`, that the scene authors inside its instance. */
export function pathsUnder(all: readonly Header[], path: string): readonly string[] {
  const addedTags = addedNodes(all)
  const added = addedTags
    .map((header) => nodePath(header))
    .filter((full) => full.startsWith(path + '/'))
  const inner = (full: string | undefined) =>
    full === undefined || !full.startsWith(path + '/') || added.some((base) => isUnder(full, base))
      ? []
      : [full.slice(path.length + 1)]
  const named = all.flatMap((header) => {
    if (header.kind === 'editable') return inner(headerField(header, 'path'))
    if (header.kind === 'connection')
      return [headerField(header, 'from'), headerField(header, 'to')].flatMap((end) => inner(end))
    if (!isNode(header)) return []
    return inner(addedTags.includes(header) ? headerField(header, 'parent') : nodePath(header))
  })
  return [...new Set(named)]
}
