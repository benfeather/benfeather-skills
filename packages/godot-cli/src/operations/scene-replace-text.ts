// A .tscn's text, edited to make one instanced node instance another scene: the no-editor path of
// scene replace-instance, safe only while no editor holds the file.
import { createHash } from 'node:crypto'

import { ToolError } from 'dev-runtime'

interface Header {
  readonly start: number
  readonly end: number
  readonly text: string
}

export interface TextReplacement {
  readonly text: string
  /** The scene the node instanced before. */
  readonly previous: string
  /**
   * The paths under the node, from it, that the scene's entries name: nodes it overrides or opens
   * as editable, parents of nodes it adds, and connection ends.
   */
  readonly paths: readonly string[]
}

const headerPattern =
  /^\[(?:node|ext_resource|sub_resource|editable|connection|gd_scene)\b[^\n]*\]$/gmu

function attribute(header: string, name: string): string | undefined {
  return new RegExp(`\\b${name}="((?:[^"\\\\]|\\\\.)*)"`, 'u').exec(header)?.[1]
}

function headers(text: string): Header[] {
  return [...text.matchAll(headerPattern)].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
    text: match[0],
  }))
}

/** A node header's path from the scene root: '.' for the root itself. */
function nodePath(header: string): string {
  const name = attribute(header, 'name') ?? ''
  const parent = attribute(header, 'parent')
  if (parent === undefined) return '.'
  return parent === '.' ? name : `${parent}/${name}`
}

const relative = (path: string) => path.replace(/^\.\//u, '').replace(/\/$/u, '')
const instanceId = (header: string) => /\binstance=ExtResource\("([^"]+)"\)/u.exec(header)?.[1]
const isNode = (header: Header) => header.text.startsWith('[node ')
/** Whether a node header adds a node, rather than overriding one its parent's instance has. */
const addsNode = (header: string) => /\b(?:type|instance)=/u.test(header)
const under = (path: string, base: string) => path === base || path.startsWith(`${base}/`)

/**
 * The paths, from a .tscn's root, that it has no node at. A path below one of its instanced nodes
 * counts as present, as that scene's own nodes aren't in the text.
 */
export function missingFrom(text: string, paths: readonly string[]): string[] {
  const nodes = headers(text).filter((header) => isNode(header))
  const own = new Set(nodes.map((header) => nodePath(header.text)))
  const instances = nodes.filter((header) => instanceId(header.text) !== undefined)
  const instanced = instances.map((header) => nodePath(header.text)).filter((path) => path !== '.')
  return paths.filter(
    (path) => !own.has(path) && !instanced.some((base) => path.startsWith(`${base}/`)),
  )
}

/** The paths, from the instance at path, that the scene's entries below it name. */
function pathsUnder(all: readonly Header[], path: string): string[] {
  const added = all
    .filter((header) => isNode(header) && addsNode(header.text))
    .map((header) => nodePath(header.text))
    .filter((full) => full.startsWith(`${path}/`))
  const inner = (full: string | undefined) =>
    full === undefined || !full.startsWith(`${path}/`) || added.some((base) => under(full, base))
      ? []
      : [full.slice(path.length + 1)]
  const named = all.flatMap((header) => {
    if (header.text.startsWith('[editable ')) return inner(attribute(header.text, 'path'))
    if (header.text.startsWith('[connection '))
      return [attribute(header.text, 'from'), attribute(header.text, 'to')].flatMap((full) =>
        inner(full),
      )
    if (!isNode(header)) return []
    return addsNode(header.text)
      ? inner(attribute(header.text, 'parent'))
      : inner(nodePath(header.text))
  })
  return [...new Set(named)]
}

/** A fresh ext_resource id, in Godot's `<n>_<suffix>` form, stable for a scene and path. */
function freshId(all: readonly Header[], path: string): string {
  const used = all.flatMap((header) => attribute(header.text, 'id') ?? [])
  const next = Math.max(0, ...used.map((id) => Math.trunc(Number(/^\d+/u.exec(id)?.[0] ?? 0)))) + 1
  return `${next}_${createHash('sha1').update(path).digest('hex').slice(0, 5)}`
}

/** Sets the gd_scene header's load_steps, where it has one, to the resources it now lists plus one. */
function recountSteps(text: string): string {
  const count = headers(text).filter((header) =>
    /^\[(?:ext|sub)_resource\b/u.test(header.text),
  ).length
  return text.replace(/^(\[gd_scene\b[^\n]*\bload_steps=)\d+/mu, `$1${count + 1}`)
}

function splice(text: string, header: Header, replacement: string): string {
  return text.slice(0, header.start) + replacement + text.slice(header.end)
}

/** The instanced node's header at path, with its ext_resource id, or the reason there is none. */
function instanceNode(all: readonly Header[], wanted: string): { node: Header; oldId: string } {
  const node = all.find((h) => h.text.startsWith('[node ') && nodePath(h.text) === wanted)
  if (node === undefined) throw new ToolError('NOT_FOUND', `The scene has no node ${wanted}.`)
  const oldId = instanceId(node.text)
  if (oldId === undefined || wanted === '.')
    throw new ToolError('NOT_INSTANCE', `${wanted} is not an instanced node below the root.`)
  return { node, oldId }
}

/**
 * Checks the scene has an instanced node at path below its root, as replaceInstanceText does first.
 *
 * @throws {ToolError} NOT_FOUND or NOT_INSTANCE.
 */
export function assertInstance(text: string, path: string): void {
  instanceNode(headers(text), relative(path))
}

/** The text without the ext_resource id, when nothing names it any more. */
function dropUnused(text: string, id: string): string {
  const stale = headers(text).find(
    (header) => header.text.startsWith('[ext_resource ') && attribute(header.text, 'id') === id,
  )
  return stale === undefined || text.includes(`ExtResource("${id}")`)
    ? text
    : text.slice(0, stale.start) + text.slice(stale.end + 1)
}

/**
 * The scene's text with the node at path instancing target (a res:// path, uid its uid:// or null)
 * instead, reusing target's ext_resource or adding one after the old, and dropping the old one when
 * nothing else names it.
 *
 * @throws {ToolError} NOT_FOUND when the scene has no node at path or no ext_resource it instances,
 *   NOT_INSTANCE when the node is the root or not an instance.
 */
export function replaceInstanceText(
  text: string,
  path: string,
  target: string,
  uid: string | null,
): TextReplacement {
  const wanted = relative(path)
  const all = headers(text)
  const { node, oldId } = instanceNode(all, wanted)
  const resources = all.filter((header) => header.text.startsWith('[ext_resource '))
  const old = resources.find((header) => attribute(header.text, 'id') === oldId)
  if (old === undefined)
    throw new ToolError(
      'NOT_FOUND',
      `The scene has no ext_resource ${oldId}, which ${wanted} instances.`,
    )
  const existing = resources.find((header) => attribute(header.text, 'path') === target)
  const id = existing === undefined ? freshId(all, target) : (attribute(existing.text, 'id') ?? '')
  const pointed = node.text.replace(
    /\binstance=ExtResource\("[^"]+"\)/u,
    () => `instance=ExtResource("${id}")`,
  )
  let next = splice(text, node, pointed)
  if (existing === undefined) {
    const uidPart = uid === null ? '' : ` uid="${uid}"`
    const line = `[ext_resource type="PackedScene"${uidPart} path="${target}" id="${id}"]`
    // The old ext_resource precedes the node, so inserting after it leaves the node's offsets as they are.
    next = `${next.slice(0, old.end)}\n${line}${next.slice(old.end)}`
  }
  return {
    text: recountSteps(dropUnused(next, oldId)),
    previous: attribute(old.text, 'path') ?? '',
    paths: pathsUnder(all, wanted),
  }
}

/** A scene file's uid: from a text scene's header, or the .import file beside an imported one. */
export function sceneUid(text: string | null, importText: string | null): string | null {
  const fromScene = text === null ? null : /^\[gd_scene\b[^\n]*\buid="([^"]+)"/mu.exec(text)?.[1]
  const fromImport = importText === null ? null : /^uid="([^"]+)"/mu.exec(importText)?.[1]
  return fromScene ?? fromImport ?? null
}
