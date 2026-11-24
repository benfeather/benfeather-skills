// The assets glb commands: what a GLB (or .gltf) holds, repointing its images' URIs, and a JSON
// Patch over its glTF JSON. Each reads and writes the file through glb-file.ts, with no engine.
import { readFileSync, renameSync, writeFileSync } from 'node:fs'

import { ToolError, type Workspace } from 'dev-runtime'
import { z } from 'zod'

import { localPath, readablePath, writablePath } from '../core/context.ts'
import { define } from '../core/operations.ts'
import { isLfsPointer } from '../setup/state.ts'
import { readGltf, writeGltf, type GltfAsset } from './glb-file.ts'
import { infoText } from './glb-info-text.ts'
import { gltfInfo, type GltfInfo } from './glb-info.ts'
import { applyPatch, patchOperation } from './json-patch.ts'

const fileField = z.string().describe('The .glb or .gltf, by its path in the project (or res://).')
const outField = z
  .string()
  .optional()
  .describe('Write the result here instead of over the file; its folder must exist.')
const reimport = 'Godot reimports it on the next editor refresh or godot-dev import.'

/** Writes the asset to `path` whole, through a temporary file beside it. */
function saveAsset(path: string, asset: GltfAsset): void {
  const bytes = writeGltf(asset)
  // Check what was written reads back before it replaces the original.
  readGltf(bytes)
  const temporary = `${path}.godot-dev-${process.pid}`
  writeFileSync(temporary, bytes)
  renameSync(temporary, path)
}

/**
 * The asset at path. A checkout made under GIT_LFS_SKIP_SMUDGE holds LFS pointers in its place,
 * which would otherwise fail as JSON that does not parse.
 */
function loadAsset(path: string): GltfAsset {
  const bytes = readFileSync(path)
  if (isLfsPointer(bytes))
    throw new ToolError(
      'LFS_POINTER',
      `${path} is a Git LFS pointer, not the asset: run git lfs pull (godot-dev setup runs it).`,
      { path, next: 'git lfs pull' },
    )
  return readGltf(bytes)
}

/** The file an edit writes: the out path, else the file itself. */
function target(ws: Workspace, file: string, out: string | undefined): string {
  return out === undefined ? localPath(ws, file, true) : writablePath(ws, out)
}

define({
  name: 'assets glb info',
  description:
    "List what a GLB or .gltf holds, from its glTF JSON, without the engine: meshes (vertices, triangles, materials, morph targets), materials (base colour, metallic and roughness with glTF's defaults, alpha mode, each texture slot's image, extensions), images (an external URI, or embedded with its MIME type and size), the node tree (marking meshes and skins), skins (joint count, root) and animations (length, channels by path). Use it instead of a script that reads the GLB's chunks.",
  schema: z.object({ file: fileField }).strict(),
  positional: ['file'],
  handler: (ctx, input): GltfInfo & { file: string; kind: string } => {
    const asset = loadAsset(readablePath(ctx.ws, input.file))
    return { file: input.file, kind: asset.kind, ...gltfInfo(asset.json) }
  },
  text: (data) => infoText(data as GltfInfo & { file: string; kind: string }),
})

/** Whether an image URI names `uri`, as written or percent-decoded. */
function sameUri(found: string, uri: string): boolean {
  if (found === uri) return true
  try {
    return decodeURIComponent(found) === uri
  } catch {
    return false
  }
}

define({
  name: 'assets glb set-uri',
  description: `Point a GLB's external image at another file: every image whose URI is from (as written, or percent-decoded) gets the URI to, such as when a model is copied out of a library with its texture renamed beside it. Fails naming the file's URIs when none matches. It rewrites the JSON chunk, keeps the BIN chunk byte for byte, and pads each chunk to 4 bytes. ${reimport}`,
  schema: z
    .object({
      file: fileField,
      from: z.string().min(1).describe("The image's current URI, such as Textures/colormap.png."),
      to: z.string().min(1).describe('Its new URI, relative to the GLB, such as bus_colormap.png.'),
      out: outField,
    })
    .strict(),
  positional: ['file', 'from', 'to'],
  handler: (ctx, input) => {
    const asset = loadAsset(localPath(ctx.ws, input.file, true))
    const images = gltfInfo(asset.json).images
    const matched = images.filter((image) => image.uri !== null && sameUri(image.uri, input.from))
    if (matched.length === 0)
      throw new ToolError(
        'IMAGE_NOT_FOUND',
        `${input.file} has no image at ${input.from}; its URIs: ${images.flatMap((image) => (image.uri === null ? [] : [image.uri])).join(', ') || 'none (its images are embedded)'}.`,
      )
    const indices = new Set(matched.map((image) => image.index))
    const entries = z.array(z.looseObject({})).parse(asset.json['images'])
    const json = {
      ...asset.json,
      images: entries.map((entry, at) => (indices.has(at) ? { ...entry, uri: input.to } : entry)),
    }
    const path = target(ctx.ws, input.file, input.out)
    saveAsset(path, { ...asset, json })
    return {
      file: path,
      images: matched.map((image) => `${image.index} ${image.name}`),
      from: input.from,
      to: input.to,
      next: reimport,
    }
  },
})

/** The patch: the inline JSON given, or the JSON file it names; one operation or a list. */
function readPatch(ws: Workspace, given: string): z.output<typeof patchOperation>[] {
  const inline = /^\s*[[{]/u.test(given)
  const text = inline ? given : readFileSync(readablePath(ws, given), 'utf8')
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch (error) {
    throw new ToolError('INVALID_ARGUMENT', `--patch is not JSON: ${String(error)}`)
  }
  const parsed = z.array(patchOperation).safeParse(Array.isArray(data) ? data : [data])
  if (!parsed.success)
    throw new ToolError(
      'INVALID_ARGUMENT',
      'The patch is not RFC 6902 JSON Patch operations.',
      parsed.error.issues,
    )
  return parsed.data
}

define({
  name: 'assets glb edit-json',
  description: `Apply an RFC 6902 JSON Patch to a GLB's (or .gltf's) glTF JSON and write the file: patch is the operations as JSON ([{"op":"replace","path":"/materials/0/pbrMetallicRoughness/metallicFactor","value":0}]) or a JSON file holding them; ops are add, remove, replace, move, copy and test, at JSON pointers. It applies whole or not at all, a failed test included, so a test op guards an edit against a file that changed. The result must still be glTF; the BIN chunk is kept byte for byte and each chunk padded to 4 bytes. Read the JSON's layout with assets glb info first. ${reimport}`,
  schema: z
    .object({
      file: fileField,
      patch: z.string().min(1).describe('The JSON Patch, inline JSON or the path of a JSON file.'),
      out: outField,
    })
    .strict(),
  positional: ['file'],
  handler: (ctx, input) => {
    const asset = loadAsset(localPath(ctx.ws, input.file, true))
    const patch = readPatch(ctx.ws, input.patch)
    const json = applyPatch(asset.json, patch)
    gltfInfo(json)
    const path = target(ctx.ws, input.file, input.out)
    saveAsset(path, { ...asset, json: z.record(z.string(), z.unknown()).parse(json) })
    return { file: path, operations: patch.length, next: reimport }
  },
})
