// Whether a new scene depends on the scene that would instance it, read from text resources.

import { ToolError } from 'dev-runtime'

import { resourceFile } from '../text-route/resource-file.ts'
import type { SceneLookup } from '../text-route/scene-lookup.ts'
import { headerField } from '../tscn/header-field.ts'
import { tscnHeaders } from '../tscn/headers.ts'
import { isResource } from '../tscn/is-resource.ts'

/** Whether the walk read every resource the target depends on, or the first file it couldn't read. */
export type CycleCheck =
  | { readonly kind: 'acyclic' }
  | { readonly kind: 'unknown'; readonly file: string }

/** What the walk reads through. */
export type CycleLookup = Pick<SceneLookup, 'resolve' | 'readResource' | 'exists'>

/** A file the walk reached: a text resource to follow, a leaf, or one it can't read. */
type Visit =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'leaf' }
  | { readonly kind: 'unknown' }

const binaryResource = /\.(?:res|scn)$/u
const textResource = /\.(?:tscn|tres)$/u

function visit(file: string, lookup: CycleLookup): Visit {
  if (binaryResource.test(file)) return { kind: 'unknown' }
  if (!textResource.test(file)) return lookup.exists(file) ? { kind: 'leaf' } : { kind: 'unknown' }
  const text = lookup.readResource(file)
  return text === null ? { kind: 'unknown' } : { kind: 'text', text }
}

type Next = { readonly files: readonly string[] } | { readonly unreadable: string }

// The files a text resource declares, or the first one whose path doesn't resolve in the checkout.
function dependencies(file: string, text: string, lookup: CycleLookup): Next {
  const files: string[] = []
  for (const tag of tscnHeaders(text).filter((header) => isResource(header))) {
    const next = resourceFile(lookup, file, tag)
    if (next === null)
      return {
        unreadable:
          headerField(tag, 'path') ?? `${headerField(tag, 'uid') ?? 'a resource'} (in ${file})`,
      }
    files.push(next)
  }
  return { files }
}

/**
 * Walks every resource `target` declares, through .tscn and .tres files; imported files, scripts
 * and other files are leaves. The walk stops at the first file it can't read: a .scn, a .res, or a
 * missing file.
 *
 * @throws ToolError SCENE_CYCLE when the target is, or depends on, `source`.
 */
export function checkCycle(source: string, target: string, lookup: CycleLookup): CycleCheck {
  const pending = [target]
  const seen = new Set<string>()
  for (let file = pending.pop(); file !== undefined; file = pending.pop()) {
    if (file === source)
      throw new ToolError('SCENE_CYCLE', 'The target scene depends on the source scene.')
    if (seen.has(file)) continue
    seen.add(file)
    const visited = visit(file, lookup)
    if (visited.kind === 'unknown') return { kind: 'unknown', file }
    if (visited.kind === 'leaf') continue
    const next = dependencies(file, visited.text, lookup)
    if ('unreadable' in next) return { kind: 'unknown', file: next.unreadable }
    pending.push(...next.files)
  }
  return { kind: 'acyclic' }
}
