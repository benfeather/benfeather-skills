// What scene rig's and scene clips' runners report, and its plain-text view.

export type Vector = readonly [number, number, number]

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
export type Travel = Readonly<{
  bone: string
  start: Vector
  end: Vector
  travel: Vector
  ground: number
  farthest: number
  turn: number
}>

/** A track, listed when scene clips is narrowed by clip or bone. */
export type Track = Readonly<{
  path: string
  type: string
  keys: number
  interpolation: number
  compressed: boolean
  times: readonly [number, number]
  first: string
  last: string
  swingDegrees?: number
}>

/** A bone's pose at a sampled time, or their mean, in the sampling's frame. */
export type SampledPose = Readonly<{
  rotation: readonly [number, number, number, number]
  degrees: Vector
  yAxis: Vector
  origin: Vector
}>

/** A clip's bone poses, sampled by scene clips --samples or --times (gd/bone_sampler.gd). */
export type BonePoses = Readonly<
  | { unavailable: string }
  | {
      frame: string
      times: readonly number[]
      bones: readonly Readonly<{
        bone: string
        samples: readonly SampledPose[]
        mean: SampledPose & Readonly<{ spreadDegrees: number }>
      }>[]
    }
>

/** One pair of clips scene clips --diff compared, or a clip only one side has. */
export type ClipPair = Readonly<{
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
    footHeight?: Readonly<
      | { unavailable: string }
      | {
          feet: readonly Readonly<{ bone: string; minY: number; maxY: number; minAt: number }>[]
          samples: number
        }
    >
    bonePoses?: BonePoses
  }>[]
  diff?: readonly ClipPair[]
  /** Every clip's name, whether or not the clip filter kept it. */
  names?: readonly string[]
}>

/** Lines of a rig shown before the rest is cut. */
const shownLines = 400

/**
 * Whether a name matches a glob (* and ?), ignoring case, as the runners' matchn does.
 * @param name - The name.
 * @param glob - The glob.
 * @returns Whether a name matches a glob.
 */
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

type Skeleton = NonNullable<RigOutcome['skeletons']>[number]
type Mesh = NonNullable<RigOutcome['meshes']>[number]
type Player = NonNullable<RigOutcome['players']>[number]

/**
 * A bone's line, indented by its depth, its scale shown only when it is not 1.
 * @param bone - The bone.
 * @returns A bone's line, indented by its depth, its scale shown only when it is not 1.
 */
function boneLine(bone: Bone): string {
  const scale = bone.scale.every((axis) => axis === 1) ? '' : ` scale (${list(bone.scale)})`
  return `${'  '.repeat(bone.depth + 1)}[${bone.index}] ${bone.name}  rest (${list(bone.origin)}) rot (${list(bone.rotation)}) deg${scale}  at (${list(bone.global)})`
}

/**
 * A skeleton's heading, then a line for each bone `glob` matches, or every bone with no glob.
 * @param skeleton - The skeleton.
 * @param glob - The glob.
 * @returns A skeleton's heading, then a line for each bone `glob` matches, or every bone with no
 *   glob.
 */
function skeletonLines(skeleton: Skeleton, glob: string): string[] {
  const patterns = glob.replaceAll(/^\{|\}$/gu, '').split(',')
  const bones = skeleton.bones.filter(
    (bone) => glob === '' || patterns.some((pattern) => globMatches(bone.name, pattern.trim())),
  )
  const matching = glob === '' ? '' : `, ${bones.length} matching ${glob}`
  return [
    `skeleton ${skeleton.path}: ${skeleton.bones.length} bones${matching}`,
    ...bones.map((bone) => boneLine(bone)),
  ]
}

function meshLine(mesh: Mesh): string {
  const skin = mesh.skinned ? `skinned to ${mesh.skeleton || '?'}` : 'not skinned'
  const shapes = mesh.blendShapes > 0 ? `, ${mesh.blendShapes} blend shapes` : ''
  return `mesh ${mesh.path}: ${skin}, ${mesh.surfaces} surfaces [${mesh.materials.join(', ')}]${shapes}`
}

/**
 * Each of a player's libraries, its clips listed under it.
 * @param player - The player.
 * @returns Each of a player's libraries, its clips listed under it.
 */
function playerLines(player: Player): string[] {
  return player.libraries.flatMap((library) => [
    `player ${player.path} library "${library.name}": ${library.clips.length} clips`,
    ...library.clips.map(
      (clip) => `  ${clip.name}  ${clip.length} s, loop ${clip.loop}, ${clip.tracks} tracks`,
    ),
  ])
}

/**
 * The rig as lines: each skeleton's bone tree, then meshes, attachments and players.
 * @param rig - The rig.
 * @returns The rig as lines.
 */
export function rigText(rig: RigOutcome & Readonly<{ scene: string; bone: string }>): string {
  return cut([
    `${rig.scene}:`,
    ...(rig.skeletons ?? []).flatMap((skeleton) => skeletonLines(skeleton, rig.bone)),
    ...(rig.meshes ?? []).map((mesh) => meshLine(mesh)),
    ...(rig.attachments ?? []).map(
      (attachment) => `attachment ${attachment.path} on ${attachment.bone}`,
    ),
    ...(rig.players ?? []).flatMap((player) => playerLines(player)),
  ]).join('\n')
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

type Clip = NonNullable<ClipsOutcome['clips']>[number]

function trackLine(track: Track): string {
  const compressed = track.compressed ? ' compressed' : ''
  const swing = track.swingDegrees === undefined ? '' : `; swing ${track.swingDegrees} deg`
  return `  ${track.path} ${track.type}${compressed}: ${track.keys} keys ${track.times[0]}..${track.times[1]} s, ${track.first} -> ${track.last}${swing}`
}

function footHeightLines(height: NonNullable<Clip['footHeight']>): string[] {
  if ('unavailable' in height) return [`  foot mesh height unavailable (${height.unavailable})`]
  return height.feet.map(
    (foot) =>
      `  ${foot.bone} lowest mesh vertex: Y ${foot.minY} to ${foot.maxY} units, minimum at ${foot.minAt} s (${height.samples} samples)`,
  )
}

/**
 * The sampling's frame, then each bone's mean pose and spread; the samples are --json's.
 * @param poses - The poses.
 * @returns The sampling's frame, then each bone's mean pose and spread.
 */
function bonePoseLines(poses: BonePoses): string[] {
  if ('unavailable' in poses) return [`  bone poses unavailable (${poses.unavailable})`]
  const space = poses.frame === 'skeleton' ? 'skeleton space' : `${poses.frame}'s space`
  return [
    `  ${poses.times.length} samples, ${poses.times[0] ?? 0} to ${poses.times.at(-1) ?? 0} s, in ${space}; mean:`,
    ...poses.bones.map(
      ({ bone, mean }) =>
        `    ${bone}: rot (${list(mean.degrees)}) deg, +Y (${list(mean.yAxis)}), at (${list(mean.origin)}), spread ${mean.spreadDegrees} deg`,
    ),
  ]
}

/**
 * A clip's line and root travel, then its tracks when they are listed.
 * @param clip - The clip.
 * @returns A clip's line and root travel, then its tracks when they are listed.
 */
function clipLines(clip: Clip): string[] {
  const types = Object.entries(clip.types).map(([type, count]) => `${type} ${count}`)
  return [
    `${clip.name}  ${clip.length} s, loop ${clip.loop}, ${clip.tracks} tracks (${types.join(', ')}); ${travelText(clip.root)}`,
    ...(clip.footHeight === undefined ? [] : footHeightLines(clip.footHeight)),
    ...(clip.bonePoses === undefined ? [] : bonePoseLines(clip.bonePoses)),
    ...(clip.trackList ?? []).map((track) => trackLine(track)),
  ]
}

/**
 * Each clip's line and travel, its tracks when listed, then any comparison.
 * @param found - What was found.
 * @returns Each clip's line and travel, its tracks when listed, then any comparison.
 */
export function clipsText(
  found: ClipsOutcome & Readonly<{ scene: string; other: string }>,
): string {
  const clips = found.clips ?? []
  const heading =
    clips.length === 0
      ? `${found.scene}: no clip matches; its clips: ${(found.names ?? []).join(', ')}`
      : `${found.scene}: ${clips.length} clips`
  const comparison =
    found.other === ''
      ? []
      : [`compared with ${found.other}:`, ...(found.diff ?? []).flatMap((pair) => pairText(pair))]
  return cut([heading, ...clips.flatMap((clip) => clipLines(clip)), ...comparison]).join('\n')
}
