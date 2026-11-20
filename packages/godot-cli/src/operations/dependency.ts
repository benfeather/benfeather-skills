import { headerField } from './header-field.ts'
import { isResource } from './is-resource.ts'
import type { Header } from './tscn-headers.ts'

/** The ext_resource the node instances. */
export function dependency(all: readonly Header[], node: Header): Header | undefined {
  const id = node.fields.get('instance')?.id
  return all.find((tag) => isResource(tag) && headerField(tag, 'id') === id)
}
