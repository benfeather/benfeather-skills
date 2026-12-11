// The scene rig and scene clips commands: a character's skeletons, meshes and players, and its
// animation clips' tracks and root travel, read headless by gd/inspect_rig.gd and
// gd/inspect_clips.gd without adding the scene to the tree.
import { ToolError } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { define } from '../core/operations.ts'
import { clipsText, rigText, type ClipsOutcome, type RigOutcome } from './rig-text.ts'
import { requireStage, runJob, sceneFields, scenePath, timeoutField } from './stage.ts'

/** What gd/inspect_clips.gd reads from its job file. */
export type ClipsJob = Readonly<{
  mode: 'clips'
  scene: string
  clip: string
  bone: string
  detail: boolean
  rootBone: string
  other: string
  top: number
  body?: string
  footBone?: string
  samples?: number
  times?: readonly number[]
  frame?: string
}>

/** What clipsJob reads from the command's input. */
export type ClipsInput = Readonly<{
  clip?: string | undefined
  bone?: string | undefined
  rootBone?: string | undefined
  top: number
  samples?: number | undefined
  times?: string | undefined
  frame?: string | undefined
}>

const invalid = (message: string) => new ToolError('INVALID_ARGUMENT', message)

/**
 * The seconds in a comma-separated --times list.
 * @param text - The text.
 * @returns The seconds in a comma-separated.
 */
function parseTimes(text: string): number[] {
  const times = text.split(',').map((part) => Number(part.trim()))
  if (times.some((time) => !Number.isFinite(time) || time < 0) || text.trim() === '')
    throw invalid(`--times ${text} is not a comma-separated list of seconds.`)
  return times
}

/**
 * The job's sampling fields: none, or the times or count with the frame, once checked.
 * @param input - The input.
 * @returns The job's sampling fields.
 */
function sampleFields(input: ClipsInput): Pick<ClipsJob, 'samples' | 'times' | 'frame'> {
  const sampling = input.samples !== undefined || input.times !== undefined
  if (input.samples !== undefined && input.times !== undefined)
    throw invalid('Give --samples or --times, not both.')
  if (!sampling && input.frame !== undefined) throw invalid('--frame needs --samples or --times.')
  if (!sampling) return {}
  if (input.bone === undefined) throw invalid('--samples and --times need --bone.')
  return {
    ...(input.samples === undefined ? {} : { samples: input.samples }),
    ...(input.times === undefined ? {} : { times: parseTimes(input.times) }),
    frame: input.frame ?? '',
  }
}

/**
 * The job for gd/inspect_clips.gd: the clips of scene, compared with other unless it is '',
 * filtered as asked; a clip or bone filter also asks for each clip's tracks, and samples or times
 * for the bone filter's poses through each clip. Throws INVALID_ARGUMENT on a bad mix.
 * @param scene - The scene.
 * @param other - The other.
 * @param input - The input.
 * @returns The job for gd/inspect_clips.gd.
 */
export function clipsJob(scene: string, other: string, input: ClipsInput): ClipsJob {
  return {
    ...sampleFields(input),
    mode: 'clips',
    scene,
    clip: input.clip ?? '',
    bone: input.bone ?? '',
    detail: input.clip !== undefined || input.bone !== undefined,
    rootBone: input.rootBone ?? '',
    other,
    top: input.top,
  }
}

const loadNote =
  'Godot instances a scene without adding it to the tree, so no _ready runs, though loading compiles its scripts (running their static initialisers).'

define({
  name: 'scene rig',
  description: `List a character scene's rig: each Skeleton3D's bones (index, parent, depth, rest origin, rest rotation in Euler degrees, rest scale, and the origin in skeleton space), each MeshInstance3D (skinned or not, its skeleton path, surfaces, materials, blend shapes), BoneAttachment3Ds and their bones, and each AnimationPlayer's libraries and clips (length, loop mode, tracks). Works on an imported model (.glb, .fbx, .blend) or a .tscn. bone keeps the bones the text lists to those whose name matches a glob such as *Hand* (--json gives all). Use it instead of a script that walks the skeleton. ${loadNote}`,
  schema: z
    .object({
      scene: sceneFields.scene,
      bone: z.string().optional().describe('Show only bones whose name matches this glob.'),
      allowErrors: sceneFields.allowErrors,
      timeout: timeoutField(120),
    })
    .strict(),
  positional: ['scene'],
  job: true,
  exclusive: true,
  needs: { memory: true },
  dev: true,
  handler: async (ctx, input) => {
    const scene = scenePath(ctx, input.scene)
    const staged = await runJob(
      ctx,
      'inspect_rig.gd',
      { mode: 'rig', scene },
      { render: 'headless', timeout: input.timeout, allowErrors: input.allowErrors },
    )
    requireStage(staged, 'SCENE_RIG_FAILED', `scene rig ${scene}`)
    const { ok: _ok, error: _error, ...rig } = staged.outcome
    return { scene, bone: input.bone ?? '', ...(rig as RigOutcome) }
  },
  text: rigText,
})

define({
  name: 'scene clips',
  description: `List the animation clips of a scene (each AnimationPlayer's libraries), an AnimationLibrary or an Animation: per clip its length, loop mode, step, tracks by type, and its root bone's travel (start, end, ground distance, farthest from start, turn about Y), the root bone being rootBone, else the first of root, hips, pelvis or the skeleton's parentless bone with a position track. clip keeps the clips whose name (library/clip) matches a glob; with clip or bone, it also lists each track (path, type, keys, interpolation, first and last key time and value, rotations in Euler degrees), bone keeping the tracks on matching bones. Each listed rotation track reports swingDegrees, the maximum shortest-arc angle from its first key to any stored key. body samples each foot’s lowest skinned mesh vertex at 31 evenly spaced times, using raw bone transform tracks and the supplied body scene. samples (N evenly spaced times, a looping clip's end left out as it repeats its start) or times (seconds, wrapped into a looping clip, else clamped) samples each bone matching bone through each clip, on the scene's one Skeleton3D, else body's: per bone and time its rotation (quaternion x, y, z, w and Euler degrees YXZ), the +Y axis it points along, and its origin, all in frame's bone's space (usually an ancestor; the skeleton's unless given), then their mean (the proper rotation mean, the chordal L2 mean of the quaternions, not averaged Euler angles; the origins' average) and spreadDegrees, the largest angle of a sample from the mean rotation. diff compares with another scene or library: clips paired by name (or the only clip of each), the tracks only one side has, and the top transform tracks that differ most (metres, or degrees for rotation) and when. Use it instead of a script that reads tracks or compares clips. ${loadNote}`,
  schema: z
    .object({
      scene: z
        .string()
        .describe('The scene, AnimationLibrary or Animation: res://player/rig.glb, or its path.'),
      clip: z
        .string()
        .optional()
        .describe('Only clips whose name matches this glob; lists their tracks.'),
      bone: z
        .string()
        .optional()
        .describe('List tracks matching a bone or node glob, or comma-separated globs.'),
      rootBone: z
        .string()
        .optional()
        .describe('The bone whose travel to report; root, hips or pelvis unless given.'),
      body: z.string().optional().describe('A skinned body scene on which to sample foot height.'),
      footBone: z
        .string()
        .min(1)
        .optional()
        .describe('Foot bone globs for --body. Defaults to *foot*,*toe*.'),
      samples: z.coerce
        .number()
        .int()
        .positive()
        .optional()
        .describe("Sample the --bone bones' poses at this many evenly spaced times per clip."),
      times: z
        .string()
        .optional()
        .describe("Sample the --bone bones' poses at these comma-separated seconds."),
      frame: z
        .string()
        .min(1)
        .optional()
        .describe('The bone whose space sampled poses are given in; the skeleton unless given.'),
      diff: z.string().optional().describe('Another scene or library to compare the clips with.'),
      top: z.coerce
        .number()
        .int()
        .positive()
        .default(10)
        .describe('Differing tracks listed per clip pair; default 10.'),
      allowErrors: sceneFields.allowErrors,
      timeout: timeoutField(180),
    })
    .strict(),
  positional: ['scene'],
  job: true,
  readsMarkdown: false,
  exclusive: true,
  needs: { memory: true },
  dev: true,
  handler: async (ctx, input) => {
    const scene = scenePath(ctx, input.scene)
    const other = input.diff === undefined ? '' : scenePath(ctx, input.diff)
    const job: ClipsJob = {
      ...clipsJob(scene, other, input),
      ...(input.body === undefined ? {} : { body: scenePath(ctx, input.body) }),
      ...(input.footBone === undefined ? {} : { footBone: input.footBone }),
    }
    const staged = await runJob(ctx, 'inspect_clips.gd', job, {
      render: 'headless',
      timeout: input.timeout,
      allowErrors: input.allowErrors,
    })
    requireStage(staged, 'SCENE_CLIPS_FAILED', `scene clips ${scene}`)
    const { ok: _ok, error: _error, ...clips } = staged.outcome
    return {
      scene,
      other: job.other,
      ...(job.body === undefined ? {} : { body: job.body }),
      ...(clips as ClipsOutcome),
    }
  },
  text: clipsText,
})
