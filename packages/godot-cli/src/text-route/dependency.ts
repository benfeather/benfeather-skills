import { headerField } from '../tscn/header-field.ts'
import type { Header } from '../tscn/headers.ts'
import { isResource } from '../tscn/is-resource.ts'

/** The ext_resource the node instances. */
export function dependency(all: readonly Header[], node: Header): Header | undefined {
  const id = node.fields.get('instance')?.id
  return all.find((tag) => isResource(tag) && headerField(tag, 'id') === id)
}
