// The scene bench command: plays a scene along a bench file's segments several times and reports
// what its frames cost.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { define, jobOf, type Context } from '../core/operations.ts'
import { outputPath } from '../output/output-path.ts'
import { frameSize, readCaptureFile } from '../scene/capture-file.ts'
import { benchFile, clipsOf } from './bench-file.ts'
import { benchSchema, type BenchInput } from './bench-input.ts'
import { playBench } from './play.ts'
import { reportOf } from './report.ts'
import { describeReport, type Described } from './report-text.ts'

/** What scene bench reports. */
interface BenchData extends Described {
  readonly report: string
}

/**
 * Plays the bench and writes report.json.
 * @param ctx - The operation's context.
 * @param input - The input.
 * @returns The verdict, a line for each segment and where the report is.
 */
async function bench(ctx: Context, input: BenchInput): Promise<BenchData> {
  const file = readCaptureFile(ctx, input.bench, benchFile)
  const clips = clipsOf(file)
  const size = frameSize(input.resolution, 1)
  const out = outputPath(ctx, {
    asked: input.out,
    name: 'bench',
    kind: 'folder',
    overwrite: input.overwrite,
  })
  const path = join(out, 'report.json')
  const names = clips.map((clip) => clip.name)
  const report = reportOf(
    { file, size, clips: names },
    await playBench(ctx, input, { file, clips, size }),
  )
  mkdirSync(out, { recursive: true })
  writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`)
  jobOf(ctx).artifact(path)
  return { ...describeReport(report), report: path }
}

define({
  name: 'scene bench',
  description:
    'Play a scene along fixed camera segments in real time and report what its frames cost, to measure a change before and after (scene bench compare). The bench file (JSON) is scene walk\'s path file (scene, setup hook, lens, settle, states, and segments of keys), with an optional warmup (seconds held at each segment\'s first pose before it is timed, default 1) and optional targets: the most a metric may be in every segment, such as { "mean_ms": 16.7, "p99_ms": 25, "max_ms": 50, "errors": 0 }. It draws offscreen at --resolution with the project\'s anti-aliasing and scaling, uncapped (no vsync, no max_fps) and with nothing presented, and holds the whole GPU lease. Each of the --runs is a Godot of its own; a number is the median of the runs, and the report keeps each run\'s. Per segment: the whole frame\'s mean, 95th and 99th percentile and maximum; frames over 33 and 50 ms; the mean of its process, physics and drawing time (drawing includes waiting for the GPU, and render_cpu_ms doesn\'t); GPU time ("not measured" where the driver gives none, as on macOS); draw calls, objects and primitives; pipelines compiled; and errors and warnings logged. report.json says what each number includes, and lists each run\'s slowest hitches with their time and slow part. A target passes or fails only when every run agrees; otherwise it is too close to call. A missed target or a logged error is a result, not a failure. Other work on the machine\'s CPU still shows: the report gives the load average.',
  schema: benchSchema,
  positional: ['bench'],
  job: true,
  readsMarkdown: false,
  exclusive: true,
  needs: { memory: true },
  dev: true,
  handler: bench,
})
