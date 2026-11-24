import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import '../../src/assets/glb.ts'
import { readGltf, writeGltf } from '../../src/assets/glb-file.ts'
import { infoText } from '../../src/assets/glb-info-text.ts'
import { gltfInfo } from '../../src/assets/glb-info.ts'
import { applyPatch } from '../../src/assets/json-patch.ts'
import { execute } from '../../src/core/operations.ts'
import { defined, fixture } from '../support/fixtures.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

/** A one-triangle glTF with an external image, a skinned node and a one-second clip. */
const triangle = {
  asset: { version: '2.0', generator: 'test' },
  buffers: [{ byteLength: 5 }],
  bufferViews: [{ buffer: 0, byteLength: 5 }],
  accessors: [
    { count: 3, type: 'VEC3', componentType: 5126 },
    { count: 2, type: 'SCALAR', componentType: 5126, max: [1], min: [0] },
  ],
  meshes: [{ name: 'Tri', primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
  materials: [{ name: 'Paint', pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
  textures: [{ source: 0 }],
  images: [{ uri: 'Textures/colour%20map.png' }],
  nodes: [{ name: 'Root', children: [1, 2] }, { name: 'Body', mesh: 0, skin: 0 }, { name: 'Hips' }],
  skins: [{ joints: [2] }],
  animations: [
    {
      name: 'Walk',
      channels: [{ sampler: 0, target: { node: 2, path: 'rotation' } }],
      samplers: [{ input: 1, output: 1 }],
    },
  ],
}

/** A GLB built by hand: its chunks in the order given, unpadded unless the data is. */
function glb(chunks: readonly (readonly [number, Buffer])[]): Buffer {
  const length = 12 + chunks.reduce((sum, [, data]) => sum + 8 + data.byteLength, 0)
  const out = Buffer.alloc(length)
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength)
  view.setUint32(0, 0x46_54_6c_67, true)
  view.setUint32(4, 2, true)
  view.setUint32(8, length, true)
  let at = 12
  for (const [type, data] of chunks) {
    view.setUint32(at, data.byteLength, true)
    view.setUint32(at + 4, type, true)
    out.set(data, at + 8)
    at += 8 + data.byteLength
  }
  return out
}
const jsonChunk = (json: unknown) => [0x4e_4f_53_4a, Buffer.from(JSON.stringify(json))] as const
const bin = [0x00_4e_49_42, Buffer.from([1, 2, 3, 4, 5, 0, 0, 0])] as const

describe('GLB chunks', () => {
  it('reads a GLB whose BIN chunk comes before its JSON, and writes the JSON first', () => {
    const asset = readGltf(glb([bin, jsonChunk(triangle)]))
    expect(asset.json).toEqual(triangle)
    const again = readGltf(writeGltf(asset))
    expect(again.json).toEqual(triangle)
    expect(again.chunks).toEqual(asset.chunks)
    expect(writeGltf(asset).readUInt32LE(16)).toBe(0x4e_4f_53_4a)
  })

  it('pads every chunk to 4 bytes and states the padded lengths', () => {
    const bytes = writeGltf(readGltf(glb([jsonChunk({ ...triangle, extras: 'x' }), bin])))
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    expect(view.getUint32(8, true)).toBe(bytes.byteLength)
    const jsonLength = view.getUint32(12, true)
    expect(jsonLength % 4).toBe(0)
    expect(bytes[20 + jsonLength - 1]).toBeOneOf([0x20, 0x7d])
    expect(view.getUint32(20 + jsonLength, true) % 4).toBe(0)
  })

  it('refuses a chunk that runs past the end of the file', () => {
    const bytes = glb([jsonChunk(triangle)])
    bytes.writeUInt32LE(9999, 12)
    expect(() => readGltf(bytes)).toThrow('past the file')
  })

  it('reads a .gltf as its JSON', () => {
    const asset = readGltf(Buffer.from(JSON.stringify(triangle)))
    expect(asset.kind).toBe('gltf')
    expect(readGltf(writeGltf(asset)).json).toEqual(triangle)
  })
})

describe('glTF info', () => {
  it('ties each material to its image, each node to its parent and each clip to its length', () => {
    const info = gltfInfo(triangle)
    expect(info.meshes[0]).toMatchObject({ vertices: 3, triangles: 1, materials: [0] })
    expect(info.materials[0]).toMatchObject({ textures: { baseColor: 0 }, metallic: 1 })
    expect(info.images[0]?.uri).toBe('Textures/colour%20map.png')
    expect(info.nodes.map((node) => node.parent)).toEqual([null, 0, 0])
    expect(info.skins[0]?.root).toBe('Hips')
    expect(info.animations[0]).toMatchObject({ seconds: 1, paths: { rotation: 1 } })
  })
})

describe('glTF info text', () => {
  const text = (json: unknown) => infoText({ ...gltfInfo(json), file: 'tri.glb', kind: 'glb' })

  it('heads each section with its count and indents each node under its parent', () => {
    const shown = text(triangle)
    expect(shown).toMatch(/^tri\.glb: glb, from test\n/u)
    expect(shown).toContain('\nmeshes (1):\n')
    expect(shown).toMatch(/\n {2}0 Root\n {4}1 Body mesh 0 skin 0\n {4}2 Hips$/u)
  })

  it("names a material's colour, blending, extensions and missing texture, and each image's data", () => {
    const shown = text({
      ...triangle,
      extensionsUsed: ['KHR_materials_unlit'],
      materials: [
        {
          name: 'Glass',
          pbrMetallicRoughness: { baseColorFactor: [1, 0.5, 0.25, 1] },
          normalTexture: { index: 9 },
          alphaMode: 'BLEND',
          doubleSided: true,
          extensions: { KHR_materials_unlit: {} },
        },
        { name: 'Plain' },
      ],
      images: [{ name: 'packed', bufferView: 0, mimeType: 'image/png' }, { name: 'empty' }],
    })
    expect(shown).toContain('extensions: KHR_materials_unlit')
    expect(shown).toMatch(/0 Glass: base 1,0.5,0.25,1, .*normal=image \?, BLEND, double-sided/u)
    expect(shown).toMatch(/1 Plain: no base colour, metallic 1, roughness 1$/mu)
    expect(shown).toContain('0 packed: embedded image/png 5 bytes')
    expect(shown).toContain('1 empty: no data')
  })

  it('leaves out what the asset lacks and cuts a long node tree, saying how to list it all', () => {
    const nodes = Array.from({ length: 400 }, (_, at) => ({ name: `n${at}` }))
    const shown = text({ asset: { version: '2.0' }, nodes })
    expect(shown).toMatch(/^tri\.glb: glb\nnodes \(400\):\n/u)
    expect(shown).not.toContain('meshes')
    expect(shown).not.toContain('n399')
    expect(shown).toMatch(/more nodes \(--json lists all\)$/u)
  })
})

describe('JSON Patch', () => {
  const doc = { a: [1, 2], b: { 'c/d': 3 } }

  it('applies each op in order, at escaped pointers, leaving the input as it was', () => {
    const result = applyPatch(doc, [
      { op: 'add', path: '/a/-', value: 3 },
      { op: 'replace', path: '/b/c~1d', value: 4 },
      { op: 'move', from: '/a/0', path: '/first' },
      { op: 'copy', from: '/b', path: '/b2' },
      { op: 'remove', path: '/b' },
      { op: 'test', path: '/first', value: 1 },
    ])
    expect(result).toEqual({ a: [2, 3], first: 1, b2: { 'c/d': 4 } })
    expect(doc).toEqual({ a: [1, 2], b: { 'c/d': 3 } })
  })

  it('fails whole, naming the op, when a test or a path does not hold', () => {
    expect(() => applyPatch(doc, [{ op: 'test', path: '/a/0', value: 9 }])).toThrow('operation 0')
    expect(() => applyPatch(doc, [{ op: 'replace', path: '/nope', value: 1 }])).toThrow('no member')
    expect(() => applyPatch(doc, [{ op: 'add', path: '/a/7', value: 1 }])).toThrow('past')
  })
})

describe('assets glb commands', () => {
  function project() {
    const repo = fixture({ 'project.godot': 'config_version=5\n' })
    cleanup.push(repo.close)
    writeFileSync(join(repo.ws.root, 'tri.glb'), glb([jsonChunk(triangle), bin]))
    return repo
  }
  const reread = (root: string) => readGltf(readFileSync(join(root, 'tri.glb')))

  it('repoints an image by its decoded URI and keeps the BIN chunk', async () => {
    const repo = project()
    const result = await execute(
      'assets glb set-uri',
      { file: 'tri.glb', from: 'Textures/colour map.png', to: 'tri_colour.png' },
      repo.ws.root,
    )
    expect(result.error).toBeNull()
    const asset = reread(repo.ws.root)
    expect(gltfInfo(asset.json).images[0]?.uri).toBe('tri_colour.png')
    expect(defined(asset.chunks[0]).data).toEqual(bin[1])
  })

  it('names an unsmudged Git LFS pointer and the pull that fetches it, not a parse failure', async () => {
    const repo = project()
    const pointer = 'version https://git-lfs.github.com/spec/v1\noid sha256:0123abcd\nsize 4096\n'
    writeFileSync(join(repo.ws.root, 'tri.glb'), pointer)
    const result = await execute('assets glb info', { file: 'tri.glb' }, repo.ws.root)
    expect(result.error?.code).toBe('LFS_POINTER')
    expect(result.error?.message).toContain('tri.glb')
    expect(result.error?.message).toContain('git lfs pull')
  })

  it('names the URIs it has when none matches', async () => {
    const repo = project()
    const result = await execute(
      'assets glb set-uri',
      { file: 'tri.glb', from: 'missing.png', to: 'x.png' },
      repo.ws.root,
    )
    expect(result.error?.message).toContain('Textures/colour%20map.png')
  })

  it('edits the JSON by a patch, and leaves the file alone when the patch fails', async () => {
    const repo = project()
    const path = '/materials/0/pbrMetallicRoughness/metallicFactor'
    const patch = JSON.stringify([{ op: 'add', path, value: 0 }])
    expect(
      (await execute('assets glb edit-json', { file: 'tri.glb', patch }, repo.ws.root)).error,
    ).toBeNull()
    expect(gltfInfo(reread(repo.ws.root).json).materials[0]?.metallic).toBe(0)
    const failing = JSON.stringify([
      { op: 'remove', path: '/materials' },
      { op: 'test', path: '/asset/version', value: '1.0' },
    ])
    const refused = await execute(
      'assets glb edit-json',
      { file: 'tri.glb', patch: failing },
      repo.ws.root,
    )
    expect(refused.error?.code).toBe('PATCH_FAILED')
    expect(reread(repo.ws.root).json['materials']).toBeDefined()
  })
})
