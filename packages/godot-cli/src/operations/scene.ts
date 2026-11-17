// The scene commands: a scene's stored tree (scene inspect), stills from its cameras (scene shot),
// a recording with a frame strip (scene movie) and per-frame property samples (scene trace). Each
// runs Godot on one scene in a private engine project, through gd/stage.gd or gd/inspect_scene.gd.
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { z } from 'zod'

import { ToolError, writablePath } from '../core/context.ts'
import { define, type Context, jobOf } from '../core/operations.ts'
import { run } from '../core/process.ts'
import { describeSpike, readTrace, spikes, summary } from './motion.ts'
import { recordVideo, type VideoReport } from './scenario-video.ts'
import {
  rendererFact,
  requireStage,
  runJob,
  runStage,
  sceneFields,
  scenePath,
  timeoutField,
  type Staged,
} from './scene-stage.ts'
import { contactSheet } from './visuals.ts'

/** Lines of a tree shown before the rest is cut. */
const shownLines = 400
/** Every connection saved in a scene has CONNECT_PERSIST; it says nothing. */
const connectPersist = 2
/** A shot whose luminance spread is under this is likely blank. */
const blankSpread = 1
const shownSpikes = 20
const stripColumns = 8
const stripTileWidth = 320
const stripMaxFrames = 240

const drawnRender = z
  .enum(['software', 'gpu'])
  .default('software')
  .describe(
    "How it draws, on a private Xvfb display: software (lavapipe, Vulkan on the CPU, present wherever Mesa is) or gpu (the graphics card's Vulkan). Default software. Never headless, which draws nothing.",
  )
const resolution = z
  .string()
  .regex(/^\d+x\d+$/u, 'WIDTHxHEIGHT, such as 1280x720')
  .optional()
  .describe("The window's size, WIDTHxHEIGHT; the project's own size unless given.")
const point = z.string().regex(/^-?[\d.]+,-?[\d.]+,-?[\d.]+$/u, 'x,y,z, such as 0,4,8')

/** X,y,z as three numbers. */
const coordinates = (text: string) => text.split(',').map(Number)

/** The output folder: the one given, else a folder in the job's own. */
function outputFolder(ctx: Context, given: string | undefined, name: string): string {
  const folder =
    given === undefined ? join(jobOf(ctx).directory, name) : writablePath(ctx.ws, given)
  mkdirSync(folder, { recursive: true })
  return folder
}

const resolutionArgs = (size: string | undefined) =>
  size === undefined ? [] : ['--resolution', size]

interface InspectedNode {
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

interface InspectedConnection {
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

/** One line per node down to maxDepth, indented by depth, with its stored props when asked. */
export function sceneTree(
  nodes: readonly InspectedNode[],
  maxDepth: number | undefined,
  props: boolean,
): string[] {
  const lines: string[] = []
  for (const node of nodes) {
    const depth = nodeDepth(node.path)
    if (maxDepth !== undefined && depth > maxDepth) continue
    const indent = '  '.repeat(depth)
    const parts = [
      `${node.unique ? '%' : ''}${node.name}`,
      `(${node.type === '' ? 'override' : node.type})`,
    ]
    if (node.script !== '') parts.push(node.script)
    if (node.instance !== '')
      parts.push(`<- ${node.instance}${node.placeholder ? ' (placeholder)' : ''}`)
    if (node.groups.length > 0) parts.push(`[${node.groups.join(', ')}]`)
    lines.push(indent + parts.join(' '))
    if (props) for (const [name, value] of node.props) lines.push(`${indent}    ${name} = ${value}`)
  }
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
      { render: 'headless', timeout: input.timeout },
    )
    requireStage(staged, 'SCENE_INSPECT_FAILED', `scene inspect ${scene}`, input.allowErrors)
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

interface Shot {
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
export function describeShot(shot: Shot): string {
  if (shot.error !== undefined) return `${shot.label}: ERROR ${shot.error}`
  const [width, height] = shot.size ?? [0, 0]
  return `${shot.path}  ${width}x${height}  luma mean ${(shot.mean ?? 0).toFixed(1)} std ${(shot.std ?? 0).toFixed(1)}  (${shot.label})`
}

interface ShotData {
  readonly renderer: string
  readonly out: string
  readonly shots: readonly string[]
  readonly sheet?: string
  readonly warning?: string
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
      look: z.array(point).default([]).describe('The x,y,z the matching at camera looks at.'),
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
        .describe("The folder for the PNGs, created; the job's own folder unless given."),
      sheet: z.boolean().default(false).describe('Also tile the shots into one labelled PNG.'),
      timeout: timeoutField(300),
    })
    .strict(),
  positional: ['scene'],
  job: true,
  exclusive: true,
  needs: { memory: true },
  dev: true,
  handler: async (ctx, input): Promise<ShotData> => {
    const out = outputFolder(ctx, input.out, 'shots')
    const job = {
      mode: 'shot',
      cameras: shotCameras(input.camera, input.at, input.look),
      settle: input.settleFrames,
      dir: out,
    }
    const staged = await runStage(ctx, input, job, {
      render: input.render,
      timeout: input.timeout,
      extra: resolutionArgs(input.resolution),
    })
    const shots = (staged.outcome['shots'] ?? []) as Shot[]
    for (const shot of shots) if (shot.path !== undefined) jobOf(ctx).artifact(shot.path)
    requireStage(staged, 'SCENE_SHOT_FAILED', 'scene shot', input.allowErrors)
    if (shots.length === 0) throw new ToolError('SCENE_SHOT_FAILED', 'The runner saved no shots.')
    const blank = shots.filter((shot) => (shot.std ?? blankSpread) < blankSpread).length
    const saved = shots.filter((shot) => shot.path !== undefined)
    const sheet =
      input.sheet && saved.length > 0
        ? await shotSheet(ctx, saved, join(out, 'sheet.png'))
        : undefined
    return {
      renderer: rendererFact(staged),
      out,
      shots: shots.map((shot) => describeShot(shot)),
      ...(sheet === undefined ? {} : { sheet }),
      ...(blank > 0
        ? { warning: `${blank} shots look blank (luminance spread under ${blankSpread})` }
        : {}),
    }
  },
})

async function shotSheet(ctx: Context, shots: readonly Shot[], output: string): Promise<string> {
  await contactSheet(ctx, {
    output,
    images: shots.map((shot) => `${shot.path}=${shot.label}`),
    names: false,
    native: false,
    columns: Math.min(4, shots.length),
  })
  return output
}

/** The strip's window in seconds, which must lie within the recording. */
export function stripWindow(text: string, seconds: number): readonly [number, number] {
  const parts = text.split(':').map(Number)
  const [start, end] = parts
  if (parts.length !== 2 || start === undefined || end === undefined || parts.some(Number.isNaN))
    throw new ToolError('INVALID_ARGUMENT', `--strip ${text} is not START:END in seconds.`)
  if (!(start >= 0 && start < end && end <= seconds))
    throw new ToolError('INVALID_ARGUMENT', `--strip ${text} must lie within 0:${seconds}.`)
  return [start, end]
}

/** The ffmpeg filter that tiles every frame of a window, and what it holds. */
export function stripFilter(
  window: readonly [number, number],
  fps: number,
): { filter: string; note: string } {
  const first = Math.round(window[0] * fps)
  const count = Math.min(stripMaxFrames, Math.max(1, Math.round((window[1] - window[0]) * fps)))
  const columns = Math.min(stripColumns, count)
  const rows = Math.ceil(count / columns)
  const last = first + count - 1
  const capped = count === stripMaxFrames ? `, capped at ${stripMaxFrames}` : ''
  return {
    filter: `select='between(n\\,${first}\\,${last})',scale=${stripTileWidth}:-2,tile=${columns}x${rows}:padding=2:color=black`,
    note: `frames ${first}-${last}, ${columns} per row, ${rows} rows${capped}`,
  }
}

async function drawStrip(
  ctx: Context,
  avi: string,
  png: string,
  filter: string,
): Promise<string | null> {
  const result = await run(
    [
      'ffmpeg',
      '-y',
      '-loglevel',
      'error',
      '-i',
      avi,
      '-vf',
      filter,
      '-frames:v',
      '1',
      '-fps_mode',
      'passthrough',
      png,
    ],
    { cwd: ctx.ws.root, env: ctx.env, signal: ctx.signal },
  )
  if (result.exitCode !== 0) return `ffmpeg could not draw the strip: ${result.output.slice(-300)}`
  jobOf(ctx).artifact(png)
  return null
}

interface MovieData {
  readonly renderer: string
  readonly frames: string
  readonly video: VideoReport
  readonly strip?: string
}

define({
  name: 'scene movie',
  description:
    "Record a scene with Godot's movie writer at fixed fps (--write-movie, --fixed-fps, --quit-after seconds*fps), so the game runs at exactly fps frames per game second however slow the drawing is, on a private Xvfb display (Linux). With ffmpeg on PATH the AVI becomes an H.264 mp4 with contact sheets of its frames; without it the AVI stays, and the result says so. strip START:END (seconds) also tiles every frame of that window, 8 to a row, into one PNG: the way to judge motion frame by frame (a hitch, a pop, a one-frame flash) that stills or a played video hide. It takes at most 240 frames, so keep it short. The setup script's frames are recorded too; frame 0 is the first drawn frame.",
  schema: z
    .object({
      ...sceneFields,
      seconds: z.coerce.number().positive().describe('Game seconds to record.'),
      fps: z.coerce.number().int().positive().default(30).describe('Frames a second; default 30.'),
      strip: z
        .string()
        .optional()
        .describe('START:END in seconds: also tile every frame of this window into one PNG.'),
      resolution,
      render: drawnRender,
      out: z
        .string()
        .optional()
        .describe(
          "The folder for the video and strip, created; the job's own folder unless given.",
        ),
      timeout: timeoutField(900),
    })
    .strict(),
  positional: ['scene'],
  job: true,
  exclusive: true,
  needs: { disk: true, memory: true },
  dev: true,
  handler: async (ctx, input): Promise<MovieData> => {
    const window = input.strip === undefined ? undefined : stripWindow(input.strip, input.seconds)
    const out = outputFolder(ctx, input.out, 'movie')
    const avi = join(jobOf(ctx).directory, 'movie.avi')
    const frames = Math.max(1, Math.round(input.seconds * input.fps))
    const extra = [
      ...resolutionArgs(input.resolution),
      '--write-movie',
      avi,
      '--fixed-fps',
      String(input.fps),
      '--quit-after',
      String(frames),
    ]
    const staged = await runStage(
      ctx,
      input,
      { mode: 'movie' },
      { render: input.render, timeout: input.timeout, extra },
    )
    requireStage(staged, 'SCENE_MOVIE_FAILED', 'scene movie', input.allowErrors)
    if (!existsSync(avi) || statSync(avi).size === 0)
      throw new ToolError(
        'SCENE_MOVIE_FAILED',
        `The movie writer wrote no AVI. Its log: ${staged.result.log ?? 'none'}.`,
      )
    const strip = await movieStrip(ctx, avi, join(out, 'strip.png'), window, input.fps)
    const video = await recordVideo(
      ctx,
      { role: 'movie', fps: input.fps, file: avi },
      jobOf(ctx).directory,
      join(out, 'movie.mp4'),
      2,
    )
    if (video.error !== undefined) throw new ToolError('SCENE_MOVIE_FAILED', video.error, video)
    return {
      renderer: rendererFact(staged),
      frames: `${frames} at ${input.fps} fps`,
      video,
      ...(strip === undefined ? {} : { strip }),
    }
  },
})

/** The strip's line: its PNG and what it holds, or why there is none; undefined when not asked. */
async function movieStrip(
  ctx: Context,
  avi: string,
  png: string,
  window: readonly [number, number] | undefined,
  fps: number,
): Promise<string | undefined> {
  if (window === undefined) return undefined
  if (Bun.which('ffmpeg', { PATH: ctx.env['PATH'] ?? '' }) === null)
    return 'none: ffmpeg is not on the PATH'
  const { filter, note } = stripFilter(window, fps)
  const failed = await drawStrip(ctx, avi, png, filter)
  if (failed !== null) throw new ToolError('SCENE_MOVIE_FAILED', failed)
  return `${png}  (${note})`
}

/** Each channel's node and property: NODE:PROP[,PROP...], the props split at commas. */
export function traceChannels(given: readonly string[]): { node: string; prop: string }[] {
  return given.flatMap((channel) => {
    const colon = channel.indexOf(':')
    if (colon <= 0 || colon === channel.length - 1)
      throw new ToolError(
        'INVALID_ARGUMENT',
        `--channel ${channel} is not NODE:PROP (such as Enemy/Body:position:y or .:global_position,rotation).`,
      )
    const node = channel.slice(0, colon)
    return channel
      .slice(colon + 1)
      .split(',')
      .map((prop) => prop.trim())
      .filter((prop) => prop !== '')
      .map((prop) => ({ node, prop }))
  })
}

interface TraceData {
  readonly csv: string
  readonly run: string
  readonly channels: readonly string[]
  readonly spikes: number
  readonly shown: readonly string[]
}

define({
  name: 'scene trace',
  description:
    "Run a scene and sample node properties every process frame (every physics tick with physics), after every other node has processed, into a CSV: frame, time (summed delta), then a column per component. Vector2/3/4 split into x,y,z,w; Color into r,g,b,a; Quaternion and Basis become Euler degrees rx,ry,rz; Transform3D origin x,y,z plus Euler degrees; Transform2D x,y,rot. Each channel is NODE:PROP (repeatable): the node's path from the scene root, then a property, a sub-path such as position:y, or several split by commas. Gives each channel's min, max, mean and median step, and its spikes: frames whose step from the one before exceeds spike times the channel's median step (any step at all for a channel otherwise still), the first 20. That is how to judge motion (jitter, pops, teleports, snapping) by numbers rather than by stills; spikes are findings, not failures. Headless unless render says otherwise, where frames aren't paced by a display: process deltas are irregular and physics ticks bunch; fixedFps gives every frame a delta of 1/fps, and a drawn render is closest to the game's real pacing.",
  schema: z
    .object({
      ...sceneFields,
      channel: z
        .array(z.string())
        .min(1)
        .describe('NODE:PROP[,PROP...], such as Enemy/Body:position:y (repeatable).'),
      frames: z.coerce
        .number()
        .int()
        .min(2)
        .default(120)
        .describe('Frames to sample; default 120.'),
      physics: z
        .boolean()
        .default(false)
        .describe('Sample each physics tick instead of each frame.'),
      spike: z.coerce
        .number()
        .positive()
        .default(6)
        .describe("A spike is a step over this many times its channel's median step; default 6."),
      fixedFps: z.coerce
        .number()
        .int()
        .positive()
        .optional()
        .describe('Give every frame a delta of 1/fixedFps.'),
      render: z
        .enum(['headless', 'software', 'gpu'])
        .default('headless')
        .describe('headless (the default), or drawn on a private Xvfb display: software or gpu.'),
      resolution,
      out: z
        .string()
        .optional()
        .describe("The CSV to write; one in the job's folder unless given."),
      timeout: timeoutField(300),
    })
    .strict(),
  positional: ['scene'],
  job: true,
  exclusive: true,
  needs: { memory: true },
  dev: true,
  handler: async (ctx, input): Promise<TraceData> => {
    const channels = traceChannels(input.channel)
    const csv =
      input.out === undefined
        ? join(jobOf(ctx).directory, 'trace.csv')
        : writablePath(ctx.ws, input.out)
    mkdirSync(dirname(csv), { recursive: true })
    const job = { mode: 'trace', channels, frames: input.frames, physics: input.physics, csv }
    const fixed = input.fixedFps === undefined ? [] : ['--fixed-fps', String(input.fixedFps)]
    const staged = await runStage(ctx, input, job, {
      render: input.render,
      timeout: input.timeout,
      extra: [...resolutionArgs(input.resolution), ...fixed],
    })
    requireStage(staged, 'SCENE_TRACE_FAILED', 'scene trace', input.allowErrors)
    jobOf(ctx).artifact(csv)
    return traceReport(staged, csv, input)
  },
  text: (data) => {
    const found = data as TraceData
    return [
      `csv: ${found.csv}`,
      `run: ${found.run}`,
      `channels (${found.channels.length}):`,
      ...found.channels.map((line) => `  ${line}`),
      `spikes: ${found.spikes}${found.spikes > found.shown.length ? `, the first ${found.shown.length}` : ''}`,
      ...found.shown.map((line) => `  ${line}`),
    ].join('\n')
  },
})

function traceReport(
  staged: Staged,
  csv: string,
  input: Readonly<{
    frames: number
    physics: boolean
    spike: number
    fixedFps?: number | undefined
  }>,
): TraceData {
  const columns = (staged.outcome['columns'] ?? []) as { name: string; wrap: number }[]
  const wraps = Object.fromEntries(columns.map((column) => [column.name, Number(column.wrap)]))
  const { frames, channels } = readTrace(readFileSync(csv, 'utf8'), wraps)
  const found = spikes(frames, channels, input.spike)
  const kind = input.physics ? 'physics ticks' : 'frames'
  const fixed = input.fixedFps === undefined ? '' : `, fixed fps ${input.fixedFps}`
  return {
    csv,
    run: `${input.frames} ${kind}, ${staged.render}${fixed}; spike over ${input.spike}x the median step`,
    channels: channels.map((channel) => summary(channel)),
    spikes: found.length,
    shown: found.slice(0, shownSpikes).map((spike) => describeSpike(spike)),
  }
}
