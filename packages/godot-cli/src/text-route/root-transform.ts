// Keeping an instance's effective transform across the text route's replacement: the old scene's
// root transform becomes an override on the node wherever the new scene's root differs from it.

import { headerField } from '../tscn/header-field.ts'
import { tscnHeaders, type Header } from '../tscn/headers.ts'
import { instanceNode } from '../tscn/instance-node.ts'
import { isNode } from '../tscn/is-node.ts'
import { nodeRelativePath } from '../tscn/node-relative-path.ts'
import { tscnTokens } from '../tscn/tokens.ts'
import { dependency } from './dependency.ts'
import { lineBreak } from './line-break.ts'
import { resourceFile } from './resource-file.ts'
import type { SceneLookup } from './scene-lookup.ts'

/** The scene text with the transform kept, or unchanged with the transform reported unknown. */
export type RootTransform = { readonly text: string; readonly transform: 'preserved' | 'unknown' }

/** A scene root: its type and the transform properties it sets. */
type Root = { readonly type: string; readonly properties: ReadonlyMap<string, string> }

const transformProperty =
  /^(?:transform|position|rotation|rotation_degrees|scale|skew|basis|quaternion|global_\w+)$/u
const defaults3D = { transform: 'Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0)' }
const defaults2D = { position: 'Vector2(0, 0)', rotation: '0', scale: 'Vector2(1, 1)', skew: '0' }

function properties(body: string): ReadonlyMap<string, string> {
  const pairs = tscnTokens(body).flatMap((name, index, parts) => {
    if (!transformProperty.test(name.text) || parts[index + 1]?.text !== '=') return []
    const offset = parts[index + 2]?.start ?? body.length
    const raw = /^(?:\w+\s*\([^)]*\)|[+\-.\w]+)/u.exec(body.slice(offset))?.[0]
    return [[name.text, raw ?? '']] satisfies [string, string][]
  })
  return new Map(pairs)
}

const body = (text: string, all: readonly Header[], node: Header) =>
  text.slice(node.end, all[all.indexOf(node) + 1]?.start)

function rootOf(file: string | null, lookup: SceneLookup, seen = new Set<string>()): Root | null {
  if (file === null || seen.has(file)) return null
  const text = lookup.read(file)
  if (text === null) return null
  seen.add(file)
  const all = tscnHeaders(text)
  const node = all.find((tag) => isNode(tag))
  if (node === undefined) return null
  const own = properties(body(text, all, node))
  const type = headerField(node, 'type')
  if (type !== undefined) return { type, properties: own }
  const base = rootOf(resourceFile(lookup, file, dependency(all, node)), lookup, seen)
  return base === null ? null : { ...base, properties: new Map([...base.properties, ...own]) }
}

function dimension(root: Root): '2D' | '3D' | null {
  const transform = root.properties.get('transform')
  if (root.type.endsWith('3D') || transform?.startsWith('Transform3D') === true) return '3D'
  const position = root.properties.get('position')
  if (root.type.endsWith('2D') || position?.startsWith('Vector2') === true) return '2D'
  return null
}

const same = (a: string, b: string) => a.replaceAll(/\s/gu, '') === b.replaceAll(/\s/gu, '')

/** The property lines that keep the old root's transform, or 'unknown' when it can't be kept. */
function overridesFor(
  old: Root | null,
  next: Root | null,
  authored: ReadonlyMap<string, string>,
): readonly string[] | 'unknown' {
  if (old === null || next === null) return 'unknown'
  const kind = dimension(next)
  if (kind === null || (old.type !== next.type && dimension(old) !== kind)) return 'unknown'
  const defaults = kind === '3D' ? defaults3D : defaults2D
  const keys = [...old.properties.keys(), ...next.properties.keys(), ...authored.keys()]
  if (keys.some((key) => !Object.hasOwn(defaults, key))) return 'unknown'
  return Object.entries(defaults).flatMap(([key, fallback]) => {
    const before = old.properties.get(key) ?? fallback
    const after = next.properties.get(key) ?? fallback
    return authored.has(key) || same(before, after) ? [] : [key + ' = ' + before]
  })
}

// The lines go first in the node's property list, right after its header's line.
function insertLines(text: string, headerEnd: number, lines: readonly string[]): string {
  const newline = lineBreak(text)
  const block = lines.map((line) => line + newline).join('')
  const lineEnd = text.indexOf('\n', headerEnd)
  if (lineEnd === -1) return text + newline + block
  return text.slice(0, lineEnd + 1) + block + text.slice(lineEnd + 1)
}

/**
 * Overrides the instanced node's transform so it keeps the old scene root's effective transform
 * once it instances `files.target`, setting only what differs and leaving authored overrides
 * alone.
 */
export function rootTransform(
  text: string,
  path: string,
  files: Readonly<{ source: string; target: string }>,
  lookup: SceneLookup,
): RootTransform {
  const all = tscnHeaders(text)
  const { node } = instanceNode(all, nodeRelativePath(path))
  const old = rootOf(resourceFile(lookup, files.source, dependency(all, node)), lookup)
  const lines = overridesFor(old, rootOf(files.target, lookup), properties(body(text, all, node)))
  if (lines === 'unknown') return { text, transform: 'unknown' }
  return { text: insertLines(text, node.end, lines), transform: 'preserved' }
}
