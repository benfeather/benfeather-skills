// What scene rig's and scene clips' runners report, and its plain-text view.

type Vector = readonly [number, number, number]

/** A bone as gd/inspect_rig.gd reports it. */
export type Bone = Readonly<{
  index: number
  name: string
  parent: string
  depth: number
  origin: Vector
  rotation: Vector
  scale: Vector
  global: Vector
}>

/** What gd/inspect_rig.gd reports. */
export type RigOutcome = Readonly<{
  skeletons?: readonly Readonly<{ path: string; motionScale: number; bones: readonly Bone[] }>[]
  meshes?: readonly Readonly<{
    path: string
    skinned: boolean
    skeleton: string
    surfaces: number
    materials: readonly string[]
    blendShapes: number
  }>[]
  attachments?: readonly Readonly<{ path: string; bone: string }>[]
  players?: readonly Readonly<{
    path: string
    root: string
    libraries: readonly Readonly<{
      name: string
      clips: readonly Readonly<{ name: string; length: number; loop: string; tracks: number }>[]
    }>[]
  }>[]
}>

/** A clip's root bone travel, as gd/inspect_clips.gd reports it. */
type Travel = Readonly<{
  bone: string
  start: Vector
  end: Vector
  travel: Vector
  ground: number
  farthest: number
  turn: number
}>

/** A track, listed when scene clips is narrowed by clip or bone. */
type Track = Readonly<{
  path: string
  type: string
  keys: number
  interpolation: number
  compressed: boolean
  times: readonly [number, number]
  first: string
  last: string
}>

/** One pair of clips scene clips --diff compared, or a clip only one side has. */
type ClipPair = Readonly<{
  clip: string
  other: string
  missing: boolean
  lengths?: readonly [number, number]
  tracks?: readonly [number, number]
  onlyOurs?: readonly string[]
  onlyTheirs?: readonly string[]
  largest?: readonly Readonly<{
    track: string
    max: number
    at: number
    keys: readonly [number, number]
  }>[]
}>

/** What gd/inspect_clips.gd reports. */
export type ClipsOutcome = Readonly<{
  clips?: readonly Readonly<{
    name: string
    length: number
    loop: string
    step: number
    tracks: number
    types: Readonly<Record<string, number>>
    root: Travel | null
    trackList?: readonly Track[]
  }>[]
  diff?: readonly ClipPair[]
  /** Every clip's name, whether or not the clip filter kept it. */
  names?: readonly string[]
}>

/** Lines of a rig shown before the rest is cut. */
const shownLines = 400

/** Whether a name matches a glob (* and ?), ignoring case, as the runners' matchn does. */
export function globMatches(name: string, glob: string): boolean {
  const pattern = glob
    .replaceAll(/[.+^${}()|[\]\\]/gu, '\\$&')
    .replaceAll('*', '.*')
    .replaceAll('?', '.')
  return new RegExp(`^${pattern}$`, 'iu').test(name)
}

const list = (values: Vector) => values.join(', ')

function cut(lines: readonly string[]): string[] {
  return lines.length > shownLines
    ? [
        ...lines.slice(0, shownLines),
        `... ${lines.length - shownLines} more lines: narrow with --bone or use --json`,
      ]
    : [...lines]
}

/** The rig as lines: each skeleton's bone tree, then meshes, attachments and players. */
export function rigText(rig: RigOutcome & Readonly<{ scene: string; bone: string }>): string {
  const lines = [`${rig.scene}:`]
  for (const skeleton of rig.skeletons ?? []) {
    const bones = skeleton.bones.filter(
      (bone) => rig.bone === '' || globMatches(bone.name, rig.bone),
    )
    lines.push(
      `skeleton ${skeleton.path}: ${skeleton.bones.length} bones${rig.bone === '' ? '' : `, ${bones.length} matching ${rig.bone}`}`,
    )
    for (const bone of bones)
      lines.push(
        `${'  '.repeat(bone.depth + 1)}[${bone.index}] ${bone.name}  rest (${list(bone.origin)}) rot (${list(bone.rotation)}) deg${bone.scale.every((axis) => axis === 1) ? '' : ` scale (${list(bone.scale)})`}  at (${list(bone.global)})`,
      )
  }
  for (const mesh of rig.meshes ?? [])
    lines.push(
      `mesh ${mesh.path}: ${mesh.skinned ? `skinned to ${mesh.skeleton || '?'}` : 'not skinned'}, ${mesh.surfaces} surfaces [${mesh.materials.join(', ')}]${mesh.blendShapes > 0 ? `, ${mesh.blendShapes} blend shapes` : ''}`,
    )
  for (const attachment of rig.attachments ?? [])
    lines.push(`attachment ${attachment.path} on ${attachment.bone}`)
  for (const player of rig.players ?? [])
    for (const library of player.libraries) {
      lines.push(`player ${player.path} library "${library.name}": ${library.clips.length} clips`)
      for (const clip of library.clips)
        lines.push(`  ${clip.name}  ${clip.length} s, loop ${clip.loop}, ${clip.tracks} tracks`)
    }
  return cut(lines).join('\n')
}

function travelText(root: Travel | null): string {
  if (root === null) return 'no root position track (name the bone with --root-bone)'
  return `root ${root.bone} moves (${list(root.travel)}), ${root.ground} m on the ground, farthest ${root.farthest} m, turns ${root.turn} deg`
}

function pairText(pair: ClipPair): string[] {
  if (pair.missing)
    return [pair.clip === '' ? `only in the other: ${pair.other}` : `only here: ${pair.clip}`]
  const [ours = 0, theirs = 0] = pair.lengths ?? []
  return [
    `${pair.clip} vs ${pair.other}: ${ours} s vs ${theirs} s, tracks ${(pair.tracks ?? []).join(' vs ')}`,
    ...(pair.onlyOurs ?? []).map((track) => `  only here: ${track}`),
    ...(pair.onlyTheirs ?? []).map((track) => `  only in the other: ${track}`),
    ...(pair.largest ?? []).map(
      (found) =>
        `  ${found.track}: up to ${found.max} at ${found.at} s (keys ${found.keys.join(' vs ')})`,
    ),
  ]
}

/** Each clip's line and travel, its tracks when listed, then any comparison. */
export function clipsText(
  found: ClipsOutcome & Readonly<{ scene: string; other: string }>,
): string {
  const count = found.clips?.length ?? 0
  const lines = [
    count === 0
      ? `${found.scene}: no clip matches; its clips: ${(found.names ?? []).join(', ')}`
      : `${found.scene}: ${count} clips`,
  ]
  for (const clip of found.clips ?? []) {
    const types = Object.entries(clip.types).map(([type, count]) => `${type} ${count}`)
    lines.push(
      `${clip.name}  ${clip.length} s, loop ${clip.loop}, ${clip.tracks} tracks (${types.join(', ')}); ${travelText(clip.root)}`,
    )
    for (const track of clip.trackList ?? [])
      lines.push(
        `  ${track.path} ${track.type}${track.compressed ? ' compressed' : ''}: ${track.keys} keys ${track.times[0]}..${track.times[1]} s, ${track.first} -> ${track.last}`,
      )
  }
  if (found.other !== '')
    lines.push(
      `compared with ${found.other}:`,
      ...(found.diff ?? []).flatMap((pair) => pairText(pair)),
    )
  return cut(lines).join('\n')
}
