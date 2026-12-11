import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { files, type Workspace } from '@benfeather-skills/engine-runtime'

import { visible } from '../change/place.ts'
import { present } from '../core/narrow.ts'
import { classDeclaration } from '../import/class-cache.ts'

// What each file Godot imports can load, from a scan of its text without the engine: the files it
// names by res:// path, by uid:// or by class_name. A res:// path that names no file (one a script
// builds, as "res://common/wear/art/masks/%s.png" or "res://levels/" + name) stands for every file
// under it, so a path the text can't settle reaches more, never less. A path built without a res://
// literal is beyond it. A res://<path> is a placeholder in a message, naming no file.

// The files whose text names others; an .import file's names count as its source's.
const scanned = /\.(?:gd|tscn|tres|gdshader|gdshaderinc|import|cfg|json|godot)$/u
const resPath = /res:\/\/(?!<)([^"'\s%{}()[\]<>,;]*)/gu
const uidPath = /uid:\/\/[0-9a-z]+/gu
const ownUid = /^\[gd_(?:scene|resource)\b[^\]\n]*\buid="(uid:\/\/[0-9a-z]+)"/mu
const importedUid = /^uid="(uid:\/\/[0-9a-z]+)"/mu
const identifier = /\b[A-Za-z_]\w*\b/gu
// A comment, which loads nothing, and in GDScript a string, which names no class: a doc comment
// or an error message may name one.
const commentLine = /^\s*#.*$/gmu
const stringOrComment =
  /"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|#.*$/gmu
// What project.godot names that a -s test never loads: the main scene, the game's own start, and
// the editor's plug-ins.
const editorOnly = /^run\/main_scene=.*$|^\[editor_plugins\][^[]*/gmu

/** Each file Godot imports, with the files it can load. */
export type ReferenceGraph = ReadonlyMap<string, readonly string[]>

/** What a file's text names, before the names are resolved to files. */
interface Names {
  readonly paths: string[]
  readonly uids: string[]
  readonly words: string[]
}

/**
 * The file a sidecar (.import, .uid) belongs to, or the path itself.
 * @param path - The path.
 * @returns The file a sidecar.
 */
export function sourceOf(path: string): string {
  return path.replace(/\.(?:import|uid)$/u, '')
}

// An add-on knows the game only by the paths its caller gives it at run time.
const intoGame = (from: string, to: string) =>
  from.startsWith('addons/') && !to.startsWith('addons/')

function namesIn(path: string, text: string): Names {
  const code = path.endsWith('.gd') ? text.replaceAll(commentLine, '') : text
  const settings = path === 'project.godot' ? code.replaceAll(editorOnly, '') : code
  // A bare res:// in an add-on is a path check or a root its caller's paths start from, not a load.
  const bare = !path.startsWith('addons/')
  return {
    paths: [...settings.matchAll(resPath)]
      .map((m) => present(m[1], 'a path'))
      .filter((p) => bare || p !== ''),
    uids: settings.match(uidPath) ?? [],
    words: path.endsWith('.gd')
      ? [...new Set(text.replaceAll(stringOrComment, '').match(identifier))]
      : [],
  }
}

/** What the scan found: each uid's file, each class's script and the names each file's text gives. */
interface Found {
  readonly uids: Map<string, string>
  readonly classes: Map<string, string>
  readonly names: Map<string, Names[]>
}

/**
 * Adds what one file's text gives to what the scan found.
 * @param tree - The tree.
 * @param path - The path.
 * @param found - What was found.
 */
function scanFile(tree: Tree, path: string, found: Found): void {
  const source = sourceOf(path)
  if (path.endsWith('.uid')) {
    found.uids.set(tree.text(path).trim(), source)
    return
  }
  if (!scanned.test(path)) return
  const text = tree.text(path)
  const uid = (path.endsWith('.import') ? importedUid : ownUid).exec(text)?.[1]
  if (uid !== undefined) found.uids.set(uid, source)
  const declared = path.endsWith('.gd') ? classDeclaration.exec(text)?.[1] : undefined
  if (declared !== undefined) found.classes.set(declared, path)
  found.names.set(source, [...(found.names.get(source) ?? []), namesIn(path, text)])
}

/**
 * The files a res:// path names: the file itself, or every file under it.
 * @param nodes - The nodes.
 * @returns The files a res:// path names.
 */
function pathResolver(nodes: readonly string[]): (path: string) => readonly string[] {
  const known = new Set(nodes)
  const cache = new Map<string, readonly string[]>()
  return (path) => {
    if (known.has(path)) return [path]
    let under = cache.get(path)
    if (under === undefined) {
      under = nodes.filter((node) => node.startsWith(path))
      cache.set(path, under)
    }
    return under
  }
}

/**
 * The files a file's names resolve to, less itself and, from an add-on, the game's.
 * @param node - The node.
 * @param found - What was found.
 * @param under - The under.
 * @returns The files a file's names resolve to, less itself and, from an add-on, the game's.
 */
function edgesOf(
  node: string,
  found: Found,
  under: (path: string) => readonly string[],
): readonly string[] {
  const edges = new Set<string>()
  for (const { paths, uids, words } of found.names.get(node) ?? [])
    for (const target of [
      ...paths.flatMap((path) => under(path)),
      ...uids.map((uid) => found.uids.get(uid) ?? ''),
      ...words.map((word) => found.classes.get(word) ?? ''),
    ])
      edges.add(target)
  edges.delete('')
  edges.delete(node)
  return [...edges].filter((to) => !intoGame(node, to))
}

/** The files a reference graph is drawn from, and how to read each one's text. */
export interface Tree {
  readonly paths: readonly string[]
  text(path: string): string
}

/**
 * The checkout as it is, a tree to draw a graph from.
 * @param ws - The checkout.
 * @returns The checkout as it is, a tree to draw a graph from.
 */
const checkoutTree = (ws: Workspace): Tree => ({
  paths: files(ws),
  text: (path) => readFileSync(join(ws.root, path), 'utf8'),
})

/**
 * The reference graph of the tree's files outside hidden folders, from their text: the checkout's
 * by default.
 * @param ws - The checkout.
 * @param tree - The tree.
 * @returns The reference graph of the tree's files outside hidden folders, from their text.
 */
export function referenceGraph(ws: Workspace, tree: Tree = checkoutTree(ws)): ReferenceGraph {
  const paths = tree.paths.filter((path) => visible(path))
  const found: Found = { uids: new Map(), classes: new Map(), names: new Map() }
  for (const path of paths) scanFile(tree, path, found)
  // A sidecar's names and uid are its source's, so the sidecar is no file of the graph's own.
  const nodes = paths.filter((path) => sourceOf(path) === path)
  const under = pathResolver(nodes)
  return new Map(nodes.map((node) => [node, edgesOf(node, found, under)]))
}

/**
 * Every file the given ones can load, themselves included.
 * @param graph - The graph.
 * @param from - Where it starts.
 * @returns Every file the given ones can load, themselves included.
 */
export function reached(graph: ReferenceGraph, from: readonly string[]): Set<string> {
  const seen = new Set<string>(from)
  const queue = [...from]
  for (let next = queue.pop(); next !== undefined; next = queue.pop())
    for (const target of graph.get(next) ?? [])
      if (!seen.has(target)) {
        seen.add(target)
        queue.push(target)
      }
  return seen
}
