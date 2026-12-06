// The scene commands: a scene's stored tree (scene inspect) and stills from its cameras
// (scene shot); scene movie and scene trace are in movie.ts and trace.ts. Each runs
// Godot on one scene in a private engine project, through gd/stage.gd or gd/inspect_scene.gd.
import { join } from 'node:path'

import { ToolError } from 'dev-runtime'
import { z } from 'zod'

import { define, type Context, jobOf } from '../core/operations.ts'
import { contactSheet } from '../engine/visuals.ts'
import { outputPath, overwriteField } from '../output/output-path.ts'
import { drawnRender, folderRule, resolution, resolutionArgs } from './options.ts'
import {
  rendererFact,
  requireStage,
  runJob,
  runStage,
  sceneFields,
  scenePath,
  timeoutField,
  type Staged,
} from './stage.ts'

/** Lines of a tree shown before the rest is cut. */
const shownLines = 400
/** Every connection saved in a scene has CONNECT_PERSIST; it says nothing. */
const connectPersist = 2
/** A shot whose luminance spread is under this is likely blank. */
const blankSpread = 1
const point = z.string().regex(/^-?[\d.]+,-?[\d.]+,-?[\d.]+$/u, 'x,y,z, such as 0,4,8')

/** X,y,z as three numbers. */
const coordinates = (text: string) => text.split(',').map(Number)

export interface InspectedNode {
  readonly path: string
  readonly name: string
  readonly type: string
  readonly groups: readonly string[]
  readonly instance: string
  readonly script: string
  readonly unique: boolean
  readonly placeholder: boolean
  readonly props: readonly (readonly [string, string])[]
}

export interface InspectedConnection {
  readonly source: string
  readonly signal: string
  readonly target: string
  readonly method: string
  readonly flags: number
  readonly binds: number
  readonly unbinds: number
}

/** 0 for the root ("."), 1 for "./Child", and so on. */
export function nodeDepth(path: string): number {
  const bare = path.replace(/^\.\//u, '')
  return bare === '.' || bare === '' ? 0 : bare.split('/').length
}

/** `<- scene` for an instanced scene, marked when it is a placeholder; nothing for any other node. */
function instancePart(node: InspectedNode): string[] {
  if (node.instance === '') return []
  return [`<- ${node.instance}${node.placeholder ? ' (placeholder)' : ''}`]
}

/** A node's line: % for a unique name, its name, (type), its script, instanced scene and groups. */
function nodeLine(node: InspectedNode): string {
  return [
    `${node.unique ? '%' : ''}${node.name}`,
    `(${node.type === '' ? 'override' : node.type})`,
    ...(node.script === '' ? [] : [node.script]),
    ...instancePart(node),
    ...(node.groups.length === 0 ? [] : [`[${node.groups.join(', ')}]`]),
  ].join(' ')
}

/** A node's line indented by its depth, then its stored props when asked. */
function nodeLines(node: InspectedNode, depth: number, props: boolean): string[] {
  const indent = '  '.repeat(depth)
  const own = indent + nodeLine(node)
  if (!props) return [own]
  return [own, ...node.props.map(([name, value]) => `${indent}    ${name} = ${value}`)]
}

/** One line per node down to maxDepth, indented by depth, with its stored props when asked. */
export function sceneTree(
  nodes: readonly InspectedNode[],
  maxDepth: number | undefined,
  props: boolean,
): string[] {
  const lines = nodes.flatMap((node) => {
    const depth = nodeDepth(node.path)
    return maxDepth !== undefined && depth > maxDepth ? [] : nodeLines(node, depth, props)
  })
  return lines.length > shownLines
    ? [...lines.slice(0, shownLines), `... ${lines.length - shownLines} more lines: use --depth`]
    : lines
}

/** `Source.signal -> Target.method`, with binds, unbinds and flags other than CONNECT_PERSIST. */
export function describeConnection(found: InspectedConnection): string {
  const extras: string[] = []
  if (found.binds > 0) extras.push(`binds ${found.binds}`)
  if (found.unbinds > 0) extras.push(`unbinds ${found.unbinds}`)
  const flags = found.flags & ~connectPersist
  if (flags !== 0) extras.push(`flags ${flags}`)
  const tail = extras.length > 0 ? `  (${extras.join(', ')})` : ''
  return `${found.source}.${found.signal} -> ${found.target}.${found.method}${tail}`
}

interface InspectData {
  readonly scene: string
  readonly nodes: number
  readonly tree: readonly string[]
  readonly connections: readonly string[]
}

define({
  name: 'scene inspect',
  description:
    "Print a scene's node tree as the scene file stores it, one node per line indented by depth: % for a scene-unique name, the name, (type), the attached script, <- scene for an instanced scene and [groups]; then its signal connections. props lists under each node the properties the scene stores for it (those differing from defaults, or overriding an instanced scene's), values cut at 120 characters. An instanced scene shows as one node; nodes below it typed (override) are the outer scene's overrides of its editable children. Godot loads the scene headless and instances nothing, so no node's code runs, though loading compiles its scripts (running their static initialisers).",
  schema: z
    .object({
      scene: sceneFields.scene,
      depth: z.coerce
        .number()
        .int()
        .nonnegative()
        .optional()
        .describe('Only nodes at most this many levels below the root.'),
      props: z.boolean().default(false).describe("List each node's stored property values."),
      allowErrors: sceneFields.allowErrors,
      timeout: timeoutField(120),
    })
    .strict(),
  positional: ['scene'],
  job: true,
  exclusive: true,
  needs: { memory: true },
  dev: true,
  handler: async (ctx, input): Promise<InspectData> => {
    const scene = scenePath(ctx, input.scene)
    const staged = await runJob(
      ctx,
      'inspect_scene.gd',
      { mode: 'inspect', scene },
      { render: 'headless', timeout: input.timeout, allowErrors: input.allowErrors },
    )
    requireStage(staged, 'SCENE_INSPECT_FAILED', `scene inspect ${scene}`)
    const nodes = (staged.outcome['nodes'] ?? []) as InspectedNode[]
    const connections = (staged.outcome['connections'] ?? []) as InspectedConnection[]
    return {
      scene,
      nodes: nodes.length,
      tree: sceneTree(nodes, input.depth, input.props),
      connections: connections.map((found) => describeConnection(found)),
    }
  },
  text: (data) => {
    const found = data as InspectData
    const connections =
      found.connections.length > 0
        ? [`connections (${found.connections.length}):`, ...found.connections.map((c) => `  ${c}`)]
        : []
    return [
      `${found.scene}: ${found.nodes} nodes, ${found.connections.length} connections`,
      ...found.tree,
      ...connections,
    ].join('\n')
  },
})

/** One shot the runner took: its label and saved PNG with size and luminance, or its error. */
export interface Shot {
  readonly label: string
  readonly path?: string
  readonly size?: readonly [number, number]
  readonly mean?: number
  readonly std?: number
  readonly error?: string
}

/** The cameras to shoot from: each named one, then a temporary one per at/look pair. */
export function shotCameras(
  cameras: readonly string[],
  at: readonly string[],
  look: readonly string[],
): Record<string, unknown>[] {
  if (at.length !== look.length)
    throw new ToolError('INVALID_ARGUMENT', 'Each --at needs a --look, in the same order.')
  return [
    ...cameras.map((path) => ({ label: path, path })),
    ...at.map((from, index) => ({
      label: `at ${from} look ${look[index]}`,
      at: coordinates(from),
      look: coordinates(look[index] ?? ''),
    })),
  ]
}

/** A shot's line: its PNG, size and luminance, or its error. */
function describeShot(shot: Shot): string {
  if (shot.error !== undefined) return `${shot.label}: ERROR ${shot.error}`
  const [width, height] = shot.size ?? [0, 0]
  return `${shot.path}  ${width}x${height}  luma mean ${(shot.mean ?? 0).toFixed(1)} std ${(shot.std ?? 0).toFixed(1)}  (${shot.label})`
}

/** A shot the runner saved a PNG for. */
type SavedShot = Shot & { readonly path: string }

/** What scene shot reports. */
export interface ShotData {
  readonly renderer: string
  readonly out: string
  readonly shots: readonly string[]
  readonly sheet?: string
  readonly warning?: string
}

/** The shots the runner reports, saved or not. */
const shotsOf = (staged: Staged): readonly Shot[] => (staged.outcome['shots'] ?? []) as Shot[]

/** The shots that saved a PNG. */
const savedShots = (shots: readonly Shot[]): SavedShot[] =>
  shots.flatMap((shot) => (shot.path === undefined ? [] : [{ ...shot, path: shot.path }]))

/** Fails with SCENE_SHOT_FAILED when the run failed, or logged errors not allowed, or shot nothing. */
function requireShots(staged: Staged, shots: readonly Shot[]): void {
  requireStage(staged, 'SCENE_SHOT_FAILED', 'scene shot')
  if (shots.length === 0) throw new ToolError('SCENE_SHOT_FAILED', 'The runner saved no shots.')
}

/**
 * The shot report: the renderer, the output folder, each shot's line and the sheet when one was
 * made, with a warning when any shot looks blank.
 */
export function shotData(
  staged: Staged,
  found: Readonly<{ out: string; shots: readonly Shot[]; sheet: string | undefined }>,
): ShotData {
  const blank = found.shots.filter((shot) => (shot.std ?? blankSpread) < blankSpread).length
  return {
    renderer: rendererFact(staged),
    out: found.out,
    shots: found.shots.map((shot) => describeShot(shot)),
    ...(found.sheet === undefined ? {} : { sheet: found.sheet }),
    ...(blank > 0
      ? { warning: `${blank} shots look blank (luminance spread under ${blankSpread})` }
      : {}),
  }
}

define({
  name: 'scene shot',
  description:
    "Draw a scene and save a PNG per camera: each camera names an existing Camera3D or Camera2D (its path from the scene root), each at/look pair places a temporary Camera3D at a point looking at another (x,y,z each); with neither, the scene's current camera. Each waits settleFrames, then saves the frame after it is drawn. It draws on a private Xvfb display started for the run (Linux), so nothing opens on the desktop. Gives each PNG with its size and luminance mean and spread (a spread near 0 means a blank image), and the renderer the engine reports; sheet also tiles the shots, labelled, into one PNG, to view instead of each.",
  schema: z
    .object({
      ...sceneFields,
      camera: z
        .array(z.string())
        .default([])
        .describe(
          'An existing Camera3D or Camera2D, by its path from the scene root (repeatable).',
        ),
      at: z
        .array(point)
        .default([])
        .describe('A temporary Camera3D at x,y,z (repeatable; pair each with a look).'),
      look: z
        .array(point)
        .default([])
        .describe(
          "The x,y,z the matching at camera looks at. The camera stays upright, so the top of the shot leans the way the look leans, however near vertical (a look straight down nudged toward -z puts -z at the top); a look straight up or down puts -z (north) at the top.",
        ),
      resolution,
      settleFrames: z.coerce
        .number()
        .int()
        .nonnegative()
        .default(60)
        .describe('Frames to wait before each capture; default 60.'),
      render: drawnRender,
      out: z
        .string()
        .optional()
        .describe(
          `The folder for the PNGs, created; the job's own folder unless given. ${folderRule}`,
        ),
      overwrite: overwriteField,
      sheet: z
        .boolean()
        .default(false)
        .describe('Also tile the shots into one labelled PNG, sheet.png in the folder.'),
      timeout: timeoutField(300),
    })
    .strict(),
  positional: ['scene'],
  job: true,
  readsMarkdown: false,
  exclusive: true,
  needs: { memory: true },
  dev: true,
  handler: async (ctx, input): Promise<ShotData> => {
    const out = outputPath(ctx, {
      asked: input.out,
      name: 'shots',
      kind: 'folder',
      overwrite: input.overwrite,
    })
    const job = {
      mode: 'shot',
      cameras: shotCameras(input.camera, input.at, input.look),
      settle: input.settleFrames,
      dir: out,
    }
    const staged = await runStage(ctx, input, job, {
      render: input.render,
      timeout: input.timeout,
      allowErrors: input.allowErrors,
      extra: resolutionArgs(input.resolution),
    })
    const shots = shotsOf(staged)
    const saved = savedShots(shots)
    // Each saved PNG is the job's, even when the run then fails.
    for (const shot of saved) jobOf(ctx).artifact(shot.path)
    requireShots(staged, shots)
    const sheet = input.sheet
      ? await shotSheet(ctx, saved, { out: join(out, 'sheet.png'), overwrite: input.overwrite })
      : undefined
    return shotData(staged, { out, shots, sheet })
  },
})

/** Tiles the saved shots, labelled, into one PNG at `out`; undefined when none was saved. */
async function shotSheet(
  ctx: Context,
  shots: readonly SavedShot[],
  sheet: Readonly<{ out: string; overwrite: boolean }>,
): Promise<string | undefined> {
  if (shots.length === 0) return undefined
  const { output } = await contactSheet(ctx, {
    ...sheet,
    images: shots.map((shot) => `${shot.path}=${shot.label}`),
    names: false,
    native: false,
    columns: Math.min(4, shots.length),
  })
  return output
}
