import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { files, type Workspace } from 'dev-runtime'

import { present } from '../core/narrow.ts'
import { classDeclaration, hiddenFromImport } from '../import/class-cache.ts'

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

/** The file a sidecar (.import, .uid) belongs to, or the path itself. */
export function sourceOf(path: string): string {
  return path.replace(/\.(?:import|uid)$/u, '')
}

/**
 * Whether Godot imports the path: no hidden folder on it and no .gdignore above it. A file in an
 * ignored folder can still be loaded by its path, as the tests in tests/ are.
 */
function godotImports(ws: Workspace, path: string, memo: Map<string, boolean>): boolean {
  return !path.split('/').some((part) => part.startsWith('.')) && !hiddenFromImport(ws, path, memo)
}

/** What Godot loads that it doesn't import: its scripts, scenes, resources and settings files. */
export const nativeResource = /\.(gd|gdshader|gdshaderinc|tscn|scn|tres|res|json|cfg|gdextension)$/u

/**
 * Whether a run can load the path: a test or scenario, run by its path, or a file Godot imports
 * (one with an .import beside it) or loads natively, outside the folders it ignores. A doc or a
 * tool's file (README.md, vitest.config.ts) is none, even when a scan from res:// passes it.
 */
export function loadable(ws: Workspace, path: string, memo: Map<string, boolean>): boolean {
  if (path.startsWith('tests/')) return true
  if (existsSync(join(ws.root, `${path}.import`))) return godotImports(ws, path, memo)
  // At the root, the game's only own file is project.godot; the rest is the toolchain's.
  const own = path.includes('/') ? nativeResource.test(path) : path === 'project.godot'
  return own && godotImports(ws, path, memo)
}

/** Whether the path is outside every hidden folder, as all Godot can load is. */
export const visible = (path: string): boolean =>
  !path.split('/').some((part) => part.startsWith('.'))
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

/** Adds what one file's text gives to what the scan found. */
function scanFile(ws: Workspace, path: string, found: Found): void {
  const source = sourceOf(path)
  if (path.endsWith('.uid')) {
    found.uids.set(readFileSync(join(ws.root, path), 'utf8').trim(), source)
    return
  }
  if (!scanned.test(path)) return
  const text = readFileSync(join(ws.root, path), 'utf8')
  const uid = (path.endsWith('.import') ? importedUid : ownUid).exec(text)?.[1]
  if (uid !== undefined) found.uids.set(uid, source)
  const declared = path.endsWith('.gd') ? classDeclaration.exec(text)?.[1] : undefined
  if (declared !== undefined) found.classes.set(declared, path)
  found.names.set(source, [...(found.names.get(source) ?? []), namesIn(path, text)])
}

/** The files a res:// path names: the file itself, or every file under it. */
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

/** The files a file's names resolve to, less itself and, from an add-on, the game's. */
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

/** The reference graph of the checkout's files outside hidden folders, from their text. */
export function referenceGraph(ws: Workspace): ReferenceGraph {
  const paths = files(ws).filter((path) => visible(path))
  const found: Found = { uids: new Map(), classes: new Map(), names: new Map() }
  for (const path of paths) scanFile(ws, path, found)
  // A sidecar's names and uid are its source's, so the sidecar is no file of the graph's own.
  const nodes = paths.filter((path) => sourceOf(path) === path)
  const under = pathResolver(nodes)
  return new Map(nodes.map((node) => [node, edgesOf(node, found, under)]))
}

/** Every file the given ones can load, themselves included. */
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
