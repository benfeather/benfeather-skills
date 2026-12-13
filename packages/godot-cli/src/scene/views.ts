// The scene views command: a photo shoot. Draws each named view of a views file offscreen, settled
// on convergence, and tiles concept | before | after rows into one sheet.
import { ToolError } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { define, jobOf } from '../core/operations.ts'
import { outputPath, overwriteField } from '../output/output-path.ts'
import { frameSize, lensOf, readCaptureFile } from './capture-file.ts'
import { displayField, drawnRender, folderRule, resolution } from './options.ts'
import { rendererFact, requireStage, runStage, outcomeOf, timeoutField } from './stage.ts'
import { pickViews, jobView, viewsFile } from './views-file.ts'
import { viewsSheet, writeViewsManifest } from './views-outputs.ts'

const shotRecord = z.looseObject({
  name: z.string(),
  path: z.string(),
  size: z.tuple([z.number(), z.number()]),
  mean: z.number(),
  std: z.number(),
  gpu_ms: z.number().optional(),
  settle: z.looseObject({ frames: z.number(), steady: z.boolean() }),
})
const viewsOutcome = z.looseObject({ shots: z.array(shotRecord), built_ms: z.number() })

/** A shot as gd/capture_views.gd records it. */
type ShotRecord = z.infer<typeof shotRecord>

/** What scene views reports. */
export interface ViewsData {
  readonly renderer: string
  readonly out: string
  readonly sheet: string
  readonly manifest: string
  readonly shots: readonly string[]
  readonly warning?: string
}

/**
 * A shot's line: its PNG, how it settled, its luma and its GPU time when measured.
 * @param shot - The shot.
 * @returns The line.
 */
function shotLine(shot: ShotRecord): string {
  const settled = shot.settle.steady ? 'settled' : 'NOT settled'
  const gpu = shot.gpu_ms === undefined ? '' : `  gpu ${shot.gpu_ms.toFixed(2)} ms/frame`
  return `${shot.path}  ${settled} after ${shot.settle.frames} frames  luma mean ${shot.mean.toFixed(1)} std ${shot.std.toFixed(1)}${gpu}`
}

define({
  name: 'scene views',
  description:
    "A photo shoot: draw each named view of a views file and save <name>.png, for before and after shots that match. The views file (JSON) names the scene, an optional setup hook, the lens, the settle's tuning and its views: each a name, a camera (at with look, or at with yaw and pitch in degrees; no at leaves it to the hook), an optional fov and concept image, and any keys of the project's own, which go to the hook. The hook script (setup in the file, or --setup) may define mount(frame) -> Node, prepare(scene), setup(scene) and apply_view(view, camera), each optional and each may await: mount builds the project's own view inside the frame and returns the node the scene goes under, prepare runs before the scene enters the tree, setup once it is in, and apply_view per view (time of day, weather) after the camera is placed. The scene draws offscreen at the full resolution behind a small window, and each view waits for its picture to settle: every 10 frames the frame is read back averaged into 48 px blocks, and two samples in a row under 0.5 luma and 0.75 chroma change (0-255) end the wait, capped at 150 frames; a view that hit the cap says NOT settled. --gpu-time adds each view's GPU ms per frame, measured on the shared card; with --timed the run holds the whole GPU lease. Writes views.json (each shot, its settle and numbers) and sheet.png: a row per view of its concept, the --before folder's <name>.png, and this shot, captioned.",
  schema: z
    .object({
      views: z.string().describe('The views file: res://, or its path in the project.'),
      view: z
        .array(z.string())
        .default([])
        .describe('Shoot only this view (repeatable); every view unless given.'),
      setup: z.string().optional().describe("The setup hook; overrides the file's setup."),
      before: z
        .string()
        .optional()
        .describe(
          "An earlier shoot's folder: its <name>.png goes beside each shot in sheet.png, for before and after.",
        ),
      resolution: resolution.default('1920x1080').describe("The shots' size; default 1920x1080."),
      gpuTime: z
        .boolean()
        .default(false)
        .describe('Time each view on the GPU (ms per frame over 60 frames); needs --render gpu.'),
      timed: z
        .boolean()
        .default(false)
        .describe(
          "Hold the whole GPU lease while timing, so the times are the card's alone; implies --gpu-time. It waits for every other drawn run, and every other waits for it.",
        ),
      render: drawnRender,
      display: displayField,
      out: z
        .string()
        .optional()
        .describe(
          `The folder for the shots, created; the job's own folder unless given. ${folderRule}`,
        ),
      overwrite: overwriteField,
      allowErrors: z
        .boolean()
        .default(false)
        .describe('Pass even though Godot logs errors; a logged error fails the run unless given.'),
      timeout: timeoutField(900),
    })
    .strict(),
  positional: ['views'],
  job: true,
  readsMarkdown: false,
  exclusive: true,
  needs: { memory: true },
  dev: true,
  handler: async (ctx, input): Promise<ViewsData> => {
    const file = readCaptureFile(ctx, input.views, viewsFile)
    const picked = pickViews(file, input.view)
    const gpu = input.gpuTime || input.timed
    if (gpu && input.render !== 'gpu')
      throw new ToolError('INVALID_ARGUMENT', '--gpu-time and --timed need --render gpu.')
    const out = outputPath(ctx, {
      asked: input.out,
      name: 'views',
      kind: 'folder',
      overwrite: input.overwrite,
    })
    const job = {
      mode: 'views',
      size: frameSize(input.resolution, 1),
      lens: lensOf(file),
      settle: file.settle,
      lead: file.lead,
      gpu,
      dir: out,
      views: picked.map((each) => jobView(each, file.fov)),
    }
    const staged = await runStage(
      ctx,
      { scene: file.scene, setup: input.setup ?? file.setup },
      job,
      {
        runner: 'capture.gd',
        render: input.render,
        display: input.display,
        timed: input.timed,
        timeout: input.timeout,
        allowErrors: input.allowErrors,
        extra: ['--resolution', '320x180', '--fixed-fps', '60'],
      },
    )
    const shots =
      staged.outcome['shots'] === undefined
        ? []
        : outcomeOf(staged, viewsOutcome, 'capture.gd').shots
    for (const shot of shots) jobOf(ctx).artifact(shot.path)
    requireStage(staged, 'SCENE_VIEWS_FAILED', 'scene views')
    const manifest = writeViewsManifest(out, { renderer: rendererFact(staged), shots })
    const sheet = await viewsSheet(ctx, { views: picked, shots, before: input.before, out })
    const unsettled = shots.filter((shot) => !shot.settle.steady).length
    return {
      renderer: rendererFact(staged),
      out,
      sheet,
      manifest,
      shots: shots.map((shot) => shotLine(shot)),
      ...(unsettled > 0
        ? { warning: `${unsettled} views hit the settle's cap before their picture settled` }
        : {}),
    }
  },
})
