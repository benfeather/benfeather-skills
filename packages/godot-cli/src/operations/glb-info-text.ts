// assets glb info's plain-text view: a section per kind of thing, the node tree indented.
import type { GltfInfo } from './glb-info.ts'

/** Lines of the node tree shown before the rest is cut. */
const shownNodes = 300

const fixed = (value: number) => Number(value.toFixed(3)).toString()

function nodeTree(info: GltfInfo): string[] {
  const children = new Map<number | null, GltfInfo['nodes'][number][]>()
  for (const node of info.nodes)
    children.set(node.parent, [...(children.get(node.parent) ?? []), node])
  const lines: string[] = []
  const visit = (parent: number | null, depth: number) => {
    for (const node of children.get(parent) ?? []) {
      const marks = [
        node.mesh === null ? '' : ` mesh ${node.mesh}`,
        node.skin === null ? '' : ` skin ${node.skin}`,
      ].join('')
      lines.push(`${'  '.repeat(depth + 1)}${node.index} ${node.name}${marks}`)
      visit(node.index, depth + 1)
    }
  }
  visit(null, 0)
  return lines.length > shownNodes
    ? [
        ...lines.slice(0, shownNodes),
        `  ... ${lines.length - shownNodes} more nodes (--json lists all)`,
      ]
    : lines
}

function materialLine(material: GltfInfo['materials'][number]): string {
  const colour =
    material.baseColor === null
      ? 'no base colour'
      : `base ${material.baseColor.map(fixed).join(',')}`
  const textures = Object.entries(material.textures).map(
    ([slot, image]) => `${slot}=image ${image ?? '?'}`,
  )
  const extras = [
    material.alphaMode === 'OPAQUE' ? '' : material.alphaMode,
    material.doubleSided ? 'double-sided' : '',
    ...material.extensions,
  ].filter((part) => part !== '')
  return `  ${material.index} ${material.name}: ${colour}, metallic ${fixed(material.metallic)}, roughness ${fixed(material.roughness)}${[...textures, ...extras].map((part) => `, ${part}`).join('')}`
}

/** The info as sections of lines, each headed by its kind and count. */
export function infoText(info: GltfInfo & Readonly<{ file: string; kind: string }>): string {
  const section = (title: string, lines: readonly string[]) =>
    lines.length === 0 ? [] : [`${title} (${lines.length}):`, ...lines]
  return [
    `${info.file}: ${info.kind}${info.generator === '' ? '' : `, from ${info.generator}`}`,
    ...(info.extensions.used.length === 0
      ? []
      : [`extensions: ${info.extensions.used.join(', ')}`]),
    ...section(
      'meshes',
      info.meshes.map(
        (mesh) =>
          `  ${mesh.index} ${mesh.name}: ${mesh.vertices} vertices, ${mesh.triangles} triangles, materials ${mesh.materials.join(',') || 'none'}${mesh.morphTargets > 0 ? `, ${mesh.morphTargets} morph targets` : ''}`,
      ),
    ),
    ...section(
      'materials',
      info.materials.map((material) => materialLine(material)),
    ),
    ...section(
      'images',
      info.images.map(
        (image) =>
          `  ${image.index} ${image.name}: ${image.uri ?? (image.embedded === null ? 'no data' : `embedded ${image.embedded.mimeType} ${image.embedded.bytes} bytes`)}`,
      ),
    ),
    ...section(
      'skins',
      info.skins.map(
        (skin) => `  ${skin.index} ${skin.name}: ${skin.joints} joints, root ${skin.root}`,
      ),
    ),
    ...section(
      'animations',
      info.animations.map(
        (clip) =>
          `  ${clip.index} ${clip.name}: ${fixed(clip.seconds)} s, ${clip.channels} channels on ${clip.nodes} nodes (${Object.entries(
            clip.paths,
          )
            .map(([path, count]) => `${path} ${count}`)
            .join(', ')})`,
      ),
    ),
    ...(info.nodes.length === 0 ? [] : [`nodes (${info.nodes.length}):`, ...nodeTree(info)]),
  ].join('\n')
}
