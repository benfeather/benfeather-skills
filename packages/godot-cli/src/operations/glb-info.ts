// What a glTF asset holds, read from its JSON alone: meshes, materials, images, nodes, skins and
// animations, each by index and name, as `assets glb info` reports them.
import { ToolError } from 'dev-runtime'
import { z } from 'zod'

const named = { name: z.string().optional() }
const index = z.number().int().nonnegative()
const textureSlot = z.looseObject({ index }).optional()

const gltfSchema = z.looseObject({
  asset: z.looseObject({ generator: z.string().optional(), version: z.string() }),
  extensionsUsed: z.array(z.string()).default([]),
  extensionsRequired: z.array(z.string()).default([]),
  accessors: z
    .array(z.looseObject({ count: index, max: z.array(z.number()).optional() }))
    .default([]),
  bufferViews: z.array(z.looseObject({ byteLength: index })).default([]),
  meshes: z
    .array(
      z.looseObject({
        ...named,
        primitives: z.array(
          z.looseObject({
            attributes: z.record(z.string(), index),
            indices: index.optional(),
            material: index.optional(),
            targets: z.array(z.unknown()).optional(),
          }),
        ),
      }),
    )
    .default([]),
  materials: z
    .array(
      z.looseObject({
        ...named,
        pbrMetallicRoughness: z
          .looseObject({
            baseColorFactor: z.array(z.number()).optional(),
            baseColorTexture: textureSlot,
            metallicFactor: z.number().optional(),
            roughnessFactor: z.number().optional(),
            metallicRoughnessTexture: textureSlot,
          })
          .optional(),
        normalTexture: textureSlot,
        occlusionTexture: textureSlot,
        emissiveTexture: textureSlot,
        alphaMode: z.string().optional(),
        doubleSided: z.boolean().optional(),
        extensions: z.record(z.string(), z.unknown()).optional(),
      }),
    )
    .default([]),
  textures: z.array(z.looseObject({ source: index.optional() })).default([]),
  images: z
    .array(
      z.looseObject({
        ...named,
        uri: z.string().optional(),
        bufferView: index.optional(),
        mimeType: z.string().optional(),
      }),
    )
    .default([]),
  nodes: z
    .array(
      z.looseObject({
        ...named,
        children: z.array(index).optional(),
        mesh: index.optional(),
        skin: index.optional(),
      }),
    )
    .default([]),
  skins: z
    .array(z.looseObject({ ...named, joints: z.array(index), skeleton: index.optional() }))
    .default([]),
  animations: z
    .array(
      z.looseObject({
        ...named,
        channels: z.array(
          z.looseObject({
            sampler: index,
            target: z.looseObject({ node: index.optional(), path: z.string() }),
          }),
        ),
        samplers: z.array(z.looseObject({ input: index })),
      }),
    )
    .default([]),
})
/** A value with every member and element readonly, all the way down. */
type Frozen<T> = T extends readonly (infer U)[]
  ? readonly Frozen<U>[]
  : T extends object
    ? { readonly [K in keyof T]: Frozen<T[K]> }
    : T
type Gltf = Frozen<z.output<typeof gltfSchema>>

/** A glTF asset's contents, as assets glb info gives them. */
export type GltfInfo = Readonly<{
  generator: string
  extensions: Readonly<{ used: readonly string[]; required: readonly string[] }>
  meshes: readonly Readonly<{
    index: number
    name: string
    primitives: number
    vertices: number
    triangles: number
    materials: readonly number[]
    morphTargets: number
    attributes: readonly string[]
  }>[]
  materials: readonly Readonly<{
    index: number
    name: string
    baseColor: readonly number[] | null
    metallic: number
    roughness: number
    alphaMode: string
    doubleSided: boolean
    /** Each texture slot that has one, and the image it shows. */
    textures: Readonly<Record<string, number | null>>
    extensions: readonly string[]
  }>[]
  images: readonly Readonly<{
    index: number
    name: string
    uri: string | null
    embedded: Readonly<{ bufferView: number; mimeType: string; bytes: number }> | null
  }>[]
  nodes: readonly Readonly<{
    index: number
    name: string
    parent: number | null
    mesh: number | null
    skin: number | null
  }>[]
  skins: readonly Readonly<{
    index: number
    name: string
    joints: number
    skeleton: number | null
    root: string
  }>[]
  animations: readonly Readonly<{
    index: number
    name: string
    seconds: number
    channels: number
    nodes: number
    paths: Readonly<Record<string, number>>
  }>[]
}>

const orName = (name: string | undefined, kind: string, at: number) => name ?? `${kind} ${at}`

function meshes(gltf: Gltf): GltfInfo['meshes'] {
  const count = (accessor: number | undefined) =>
    accessor === undefined ? 0 : (gltf.accessors[accessor]?.count ?? 0)
  return gltf.meshes.map((mesh, at) => ({
    index: at,
    name: orName(mesh.name, 'mesh', at),
    primitives: mesh.primitives.length,
    vertices: mesh.primitives.reduce((sum, p) => sum + count(p.attributes['POSITION']), 0),
    triangles: mesh.primitives.reduce(
      (sum, p) => sum + Math.floor((count(p.indices) || count(p.attributes['POSITION'])) / 3),
      0,
    ),
    materials: [
      ...new Set(mesh.primitives.flatMap((p) => (p.material === undefined ? [] : [p.material]))),
    ],
    morphTargets: Math.max(0, ...mesh.primitives.map((p) => p.targets?.length ?? 0)),
    attributes: [...new Set(mesh.primitives.flatMap((p) => Object.keys(p.attributes)))].toSorted(),
  }))
}

type Material = Gltf['materials'][number]
type Pbr = NonNullable<Material['pbrMetallicRoughness']>

/** The image each of a material's texture slots shows, by slot; null where its texture has none. */
function materialTextures(gltf: Gltf, material: Material, pbr: Pbr): Record<string, number | null> {
  const slots = {
    baseColor: pbr.baseColorTexture,
    metallicRoughness: pbr.metallicRoughnessTexture,
    normal: material.normalTexture,
    occlusion: material.occlusionTexture,
    emissive: material.emissiveTexture,
  }
  const textures: Record<string, number | null> = {}
  for (const [slot, texture] of Object.entries(slots))
    if (texture !== undefined) textures[slot] = gltf.textures[texture.index]?.source ?? null
  return textures
}

function materials(gltf: Gltf): GltfInfo['materials'] {
  return gltf.materials.map((material, at) => {
    const pbr: Pbr = material.pbrMetallicRoughness ?? {}
    return {
      index: at,
      name: orName(material.name, 'material', at),
      baseColor: pbr.baseColorFactor ?? null,
      // The glTF defaults: a material with no factor is fully metallic and rough.
      metallic: pbr.metallicFactor ?? 1,
      roughness: pbr.roughnessFactor ?? 1,
      alphaMode: material.alphaMode ?? 'OPAQUE',
      doubleSided: material.doubleSided ?? false,
      textures: materialTextures(gltf, material, pbr),
      extensions: Object.keys(material.extensions ?? {}),
    }
  })
}

function images(gltf: Gltf): GltfInfo['images'] {
  return gltf.images.map((image, at) => ({
    index: at,
    name: orName(image.name, 'image', at),
    uri: image.uri ?? null,
    embedded:
      image.bufferView === undefined
        ? null
        : {
            bufferView: image.bufferView,
            mimeType: image.mimeType ?? '',
            bytes: gltf.bufferViews[image.bufferView]?.byteLength ?? 0,
          },
  }))
}

function nodes(gltf: Gltf): GltfInfo['nodes'] {
  const parents = new Map<number, number>()
  for (const [at, node] of gltf.nodes.entries())
    for (const child of node.children ?? []) parents.set(child, at)
  return gltf.nodes.map((node, at) => ({
    index: at,
    name: orName(node.name, 'node', at),
    parent: parents.get(at) ?? null,
    mesh: node.mesh ?? null,
    skin: node.skin ?? null,
  }))
}

function animations(gltf: Gltf): GltfInfo['animations'] {
  return gltf.animations.map((animation, at) => {
    const paths: Record<string, number> = {}
    for (const channel of animation.channels)
      paths[channel.target.path] = (paths[channel.target.path] ?? 0) + 1
    // A clip lasts until its latest key: the max of its samplers' input accessors.
    const ends = animation.samplers.map((sampler) => gltf.accessors[sampler.input]?.max?.[0] ?? 0)
    return {
      index: at,
      name: orName(animation.name, 'animation', at),
      seconds: Math.max(0, ...ends),
      channels: animation.channels.length,
      nodes: new Set(animation.channels.map((channel) => channel.target.node)).size,
      paths,
    }
  })
}

/**
 * What a glTF asset's JSON describes.
 *
 * @throws ToolError INVALID_GLB when the JSON is not glTF 2.0's shape.
 */
export function gltfInfo(json: unknown): GltfInfo {
  const parsed = gltfSchema.safeParse(json)
  if (!parsed.success)
    throw new ToolError(
      'INVALID_GLB',
      `its JSON is not glTF: ${parsed.error.issues[0]?.message ?? ''}`,
      parsed.error.issues,
    )
  const gltf = parsed.data
  const nodeName = (at: number | undefined) =>
    at === undefined ? '' : orName(gltf.nodes[at]?.name, 'node', at)
  return {
    generator: gltf.asset.generator ?? '',
    extensions: { used: gltf.extensionsUsed, required: gltf.extensionsRequired },
    meshes: meshes(gltf),
    materials: materials(gltf),
    images: images(gltf),
    nodes: nodes(gltf),
    skins: gltf.skins.map((skin, at) => ({
      index: at,
      name: orName(skin.name, 'skin', at),
      joints: skin.joints.length,
      skeleton: skin.skeleton ?? null,
      root: nodeName(skin.skeleton ?? skin.joints[0]),
    })),
    animations: animations(gltf),
  }
}
