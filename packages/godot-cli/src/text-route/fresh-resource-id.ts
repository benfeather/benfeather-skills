// A new ext_resource id for a .tscn, in Godot's own `<n>_<hash>` form.

import { createHash } from 'node:crypto'

import { headerField } from '../tscn/header-field.ts'
import type { Header } from '../tscn/headers.ts'

/**
 * An id no declaration in the scene uses: one past the highest numeric prefix, then a short hash of
 * the resource's path, as the editor writes them.
 *
 * @param all - Every tag header of the scene.
 * @param path - The res:// path of the resource being declared.
 * @returns The new id.
 */
export function freshResourceId(all: readonly Header[], path: string): string {
  const used = all.flatMap((header) => headerField(header, 'id') ?? [])
  const next = Math.max(0, ...used.map((id) => Number(/^\d+/u.exec(id)?.[0] ?? 0))) + 1
  return next + '_' + createHash('sha1').update(path).digest('hex').slice(0, 5)
}
