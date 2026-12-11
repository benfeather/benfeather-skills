import { closeSync, existsSync, openSync, readFileSync, readSync } from 'node:fs'
import { join, posix } from 'node:path'

import { files, type Workspace } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { importedIn, inCheckout } from '../change/place.ts'

// A headless import can't tell a texture is used in 3D, so it leaves a new one lossless and
// waiting on 3D detection (detect_3d/compress_to=1); the first editor to show it in 3D rewrites
// its .import to VRAM compression, leaving the checkout dirty (#145, #187).
const fix =
  'set compress/mode=2, mipmaps/generate=true and detect_3d/compress_to=0 (a normal map also compress/normal_map=1, roughness/mode=1 and roughness/src_normal its own res:// path), as an editor writes it, then import'
const material3d = new Set(['StandardMaterial3D', 'ORMMaterial3D'])

interface Section {
  readonly type: string
  readonly id: string
  readonly text: string
}

const read = (ws: Workspace, path: string) => readFileSync(join(ws.root, path), 'utf8')
const resPath = (path: string) => path.replace(/^res:\/\//u, '')
const attribute = (header: string, name: string) =>
  new RegExp(`\\b${name}="([^"]*)"`, 'u').exec(header)?.[1] ?? ''

/**
 * Each texture whose .import still waits on 3D detection, with whether a model's import made it.
 * @param ws - The checkout.
 * @param paths - The paths.
 * @returns Each texture whose .import still waits on 3D detection, with whether a model's import
 *   made it.
 */
function waiting(ws: Workspace, paths: readonly string[]): Map<string, boolean> {
  const found = new Map<string, boolean>()
  for (const path of paths.filter((p) => p.endsWith('.import'))) {
    const text = read(ws, path)
    if (/^importer="texture"$/mu.test(text) && /^detect_3d\/compress_to=1$/mu.test(text))
      found.set(path.slice(0, -'.import'.length), /^"md5":/mu.test(text))
  }
  return found
}

/**
 * A .glb's JSON chunk, read without the rest of the file, or a .gltf's JSON.
 * @param path - The path.
 * @returns A .glb's JSON chunk, read without the rest of the file, or a .gltf's JSON.
 */
function gltfText(path: string): string {
  if (path.endsWith('.gltf')) return readFileSync(path, 'utf8')
  const fd = openSync(path, 'r')
  try {
    const header = Buffer.alloc(20)
    if (readSync(fd, header, 0, 20, 0) < 20 || header.toString('latin1', 0, 4) !== 'glTF') return ''
    const chunk = Buffer.alloc(header.readUInt32LE(12))
    readSync(fd, chunk, 0, chunk.length, 20)
    return chunk.toString('utf8')
  } finally {
    closeSync(fd)
  }
}

const gltfImages = z.object({ images: z.array(z.object({ uri: z.unknown() })).optional() })

/**
 * The files a model's images name by uri; none for a model git LFS hasn't fetched or can't parse.
 * @param ws - The checkout.
 * @param model - The model.
 * @returns The files a model's images name by uri.
 */
function modelImages(ws: Workspace, model: string): string[] {
  let gltf: z.infer<typeof gltfImages>
  try {
    gltf = gltfImages.parse(JSON.parse(gltfText(join(ws.root, model))))
  } catch {
    return []
  }
  return (gltf.images ?? []).flatMap(({ uri }) =>
    typeof uri === 'string' && !uri.startsWith('data:')
      ? [posix.normalize(posix.join(posix.dirname(model), decodeURIComponent(uri)))]
      : [],
  )
}

/**
 * A scene's or resource's sections, its [resource] taking the file's own type.
 * @param text - The text.
 * @returns A scene's or resource's sections, its [resource] taking the file's own type.
 */
function sections(text: string): Section[] {
  const own = attribute(/^\[gd_resource [^\n]*/u.exec(text)?.[0] ?? '', 'type')
  return text.split(/^(?=\[)/mu).map((block) => {
    const header = block.replace(/\n.*/su, '')
    const type = header.startsWith('[resource]') ? own : attribute(header, 'type')
    return { type, id: attribute(header, 'id'), text: block }
  })
}

/**
 * Whether a ShaderMaterial's shader, its own sub-resource or a file, is a spatial one.
 * @param ws - The checkout.
 * @param material - The material.
 * @param all - Every one.
 * @returns Whether a ShaderMaterial's shader, its own sub-resource or a file, is a spatial one.
 */
function spatialShader(ws: Workspace, material: Section, all: readonly Section[]): boolean {
  const reference = /^shader = (Ext|Sub)Resource\("([^"]+)"\)/mu.exec(material.text)
  if (reference === null) return false
  const external = reference[1] === 'Ext'
  const kind = external ? '[ext_resource ' : '[sub_resource '
  const target = all.find((s) => s.id === reference[2] && s.text.startsWith(kind))
  if (target === undefined) return false
  const path = resPath(attribute(target.text, 'path'))
  const code = external ? (existsSync(join(ws.root, path)) ? read(ws, path) : '') : target.text
  return /shader_type\s+spatial/u.test(code)
}

/**
 * The textures a scene's or resource's 3D materials use.
 * @param ws - The checkout.
 * @param text - The text.
 * @returns The textures a scene's or resource's 3D materials use.
 */
function materialTextures(ws: Workspace, text: string): string[] {
  const all = sections(text)
  const external = new Map(
    all
      .filter((s) => s.text.startsWith('[ext_resource '))
      .map((s) => [s.id, resPath(attribute(s.text, 'path'))]),
  )
  return all
    .filter(
      (s) => material3d.has(s.type) || (s.type === 'ShaderMaterial' && spatialShader(ws, s, all)),
    )
    .flatMap((s) => [...s.text.matchAll(/ExtResource\("([^"]+)"\)/gu)].flatMap((m) => m.slice(1)))
    .flatMap((id) => external.get(id) ?? [])
}

/**
 * The model whose import extracted a texture: the one beside it whose name starts its name.
 * @param paths - The paths.
 * @param texture - The texture.
 * @returns The model whose import extracted a texture.
 */
function extractingModel(paths: readonly string[], texture: string): string | undefined {
  const dir = posix.dirname(texture)
  return paths
    .filter(
      (p) =>
        /\.(glb|gltf|fbx|blend)$/u.test(p) &&
        posix.dirname(p) === dir &&
        posix.basename(texture).startsWith(posix.basename(p).replace(/\.[^.]+$/u, '_')),
    )
    .toSorted((a, b) => b.length - a.length)[0]
}

/**
 * The first model, scene or resource found using each texture in 3D.
 * @param ws - The checkout.
 * @param paths - The paths.
 * @returns The first model, scene or resource found using each texture in 3D.
 */
function users(ws: Workspace, paths: readonly string[]): Map<string, string> {
  const used = new Map<string, string>()
  for (const path of paths) {
    const textures = /\.(glb|gltf)$/u.test(path)
      ? modelImages(ws, path)
      : /\.(tscn|tres)$/u.test(path)
        ? materialTextures(ws, read(ws, path))
        : []
    for (const texture of textures) if (!used.has(texture)) used.set(texture, path)
  }
  return used
}

/**
 * Each texture a model or a 3D material uses whose .import still waits on 3D detection, naming the
 * user and the settings an editor would write.
 * @param ws - The checkout.
 * @param paths - The paths.
 * @returns Each texture a model or a 3D material uses whose .import still waits on 3D detection.
 */
function texture3dProblems(ws: Workspace, paths: readonly string[]): string[] {
  const candidates = waiting(ws, paths)
  if (candidates.size === 0) return []
  const used = users(ws, paths)
  return [...candidates]
    .flatMap(([texture, extracted]) => {
      const user =
        used.get(texture) ??
        (extracted
          ? (extractingModel(paths, texture) ?? 'a model it was extracted from')
          : undefined)
      return user === undefined
        ? []
        : [
            `${texture}.import: ${user} uses it in 3D, but it says detect_3d/compress_to=1, so the first editor to show it rewrites it: ${fix}`,
          ]
    })
    .toSorted()
}

/**
 * Each texture in the checkout a model or 3D material uses whose .import still waits on 3D
 * detection, the .import files Godot never reads (under a hidden folder or a .gdignore) and the
 * add-ons' own, which are vendored, left out.
 * @param ws - The checkout.
 * @returns Each texture in the checkout a model or 3D material uses whose .import still waits on 3D
 *   detection.
 */
export function textureAudit(ws: Workspace): string[] {
  const holds = inCheckout(ws)
  const memo = new Map<string, boolean>()
  return texture3dProblems(
    ws,
    files(ws).filter(
      (path) =>
        !path.endsWith('.import') || (!path.startsWith('addons/') && importedIn(holds, path, memo)),
    ),
  )
}
