// The ext_resource a repointed node will instance: a matching declaration the scene already has, or
// a new one under a fresh id.

import { headerField } from '../tscn/header-field.ts'
import type { Header } from '../tscn/headers.ts'
import { isResource } from '../tscn/is-resource.ts'
import { freshResourceId } from './fresh-resource-id.ts'

/** The id the node will instance, and the declaration's line when the scene needs a new one. */
export type TargetDeclaration = Readonly<{ id: string; line: string | null }>

function declaration(target: string, uid: string | null, id: string): string {
  const fields = { type: 'PackedScene', uid, path: target, id }
  const attributes = Object.entries(fields).flatMap(([key, value]) =>
    value === null ? [] : [key + '=' + JSON.stringify(value)],
  )
  return '[ext_resource ' + attributes.join(' ') + ']'
}

/**
 * Finds the PackedScene declaration for `target` (with `uid`, when it has one) among the scene's
 * headers `all`, or makes a new one when none matches.
 */
export function targetDeclaration(
  all: readonly Header[],
  target: string,
  uid: string | null,
): TargetDeclaration {
  const existing = all.find(
    (header) =>
      isResource(header) &&
      headerField(header, 'path') === target &&
      (headerField(header, 'uid') ?? null) === uid &&
      headerField(header, 'type') === 'PackedScene',
  )
  const id = headerField(existing, 'id')
  if (id !== undefined) return { id, line: null }
  const fresh = freshResourceId(all, target)
  return { id: fresh, line: declaration(target, uid, fresh) }
}
