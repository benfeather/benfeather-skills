import { headerField } from './header-field.ts'
import type { Header } from './tscn-headers.ts'

/** The node's path from the scene root, '.' for the root. */
export function nodePath(header: Header): string {
  const parent = headerField(header, 'parent')
  const name = headerField(header, 'name') ?? ''
  if (parent === undefined) return '.'
  return parent === '.' ? name : parent + '/' + name
}
