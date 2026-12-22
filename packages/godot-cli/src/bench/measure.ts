// The bench's numbers: one run's frames, as gd/bench.gd writes them, to a value for each metric,
// and several runs to a median that keeps each run's value.
import { z } from 'zod'

import { valueAt } from '../core/narrow.ts'
import { isKnownError, type KnownErrors } from '../core/known-errors.ts'

/** Slowest frames of a run kept with their time and parts. */
const keptHitches = 10
/** Decimals a value is rounded to: a microsecond of a millisecond. */
const decimals = 3

/** The bench's metrics, each better when lower, in the order a report lists them. */
export const metrics = [
  'mean_ms',
  'p95_ms',
  'p99_ms',
  'max_ms',
  'over_33',
  'over_50',
  'process_ms',
  'physics_ms',
  'draw_ms',
  'render_cpu_ms',
  'gpu_ms',
  'draw_calls',
  'objects',
  'primitives',
  'pipelines',
  'errors',
  'warnings',
] as const

/** A number the bench gives a segment. */
export type Metric = (typeof metrics)[number]

/** What each number includes, written in the report beside them. */
export const includes: Readonly<Record<Metric | 'median', string>> = {
  median: 'the middle value of the runs, each run a Godot of its own; runs holds every one',
  mean_ms:
    'a whole frame, from one process step to the next: physics, process, drawing and any wait for the GPU, with no window presented and no vsync or frame cap',
  p95_ms: 'the whole frame 95% of frames are no slower than',
  p99_ms: 'the whole frame 99% of frames are no slower than',
  max_ms: 'the slowest whole frame',
  over_33: 'frames over 33.3 ms',
  over_50: 'frames over 50 ms',
  process_ms: "mean from the process step's start to drawing's: _process, tweens, deferred calls",
  physics_ms:
    "mean from the frame's first physics tick to its process step: _physics_process and the physics server, 0 in a frame with no tick",
  draw_ms: "mean of drawing on the CPU's side, any wait for the GPU included",
  render_cpu_ms:
    "mean CPU time of drawing the bench's viewports, no wait included: a draw_ms far above it is a wait for the GPU",
  gpu_ms: "mean GPU time of the bench's viewports; null when the driver gives none",
  draw_calls: "mean a frame, over the bench's viewports: visible, shadow and canvas passes",
  objects: 'as draw_calls',
  primitives: 'as draw_calls',
  pipelines: 'render pipelines compiled during the segment',
  errors: 'errors logged during the segment, less engine.knownErrors',
  warnings: 'warnings logged during the segment',
}

/** A line Godot logged, as gd/bench_log.gd writes it. */
export const logged = z.object({ line: z.string(), count: z.number() })

/** A line Godot logged, and how many times. */
export type Logged = Readonly<z.infer<typeof logged>>

/** One segment of one run, as gd/bench.gd writes it; the arrays hold microseconds a frame. */
export const rawClip = z.object({
  frames: z.array(z.number()).min(1),
  process: z.array(z.number()),
  physics: z.array(z.number()),
  draw: z.array(z.number()),
  render_cpu_ms: z.number(),
  gpu_ms: z.number(),
  draw_calls: z.number(),
  objects: z.number(),
  primitives: z.number(),
  pipelines: z.number(),
  log: z.array(logged),
})

/** One segment of one run. */
export type RawClip = z.infer<typeof rawClip>

/** One run, as gd/bench.gd writes it: its segments, and what Godot logged outside them. */
export const rawRun = z.object({
  engine: z.string(),
  clips: z.array(rawClip),
  outside: z.array(logged),
})

/** A segment's values in one run; null is one the machine could not measure. */
export type Values = Readonly<Record<Metric, number | null>>

/** A frame over 33.3 ms: when it began, in seconds into the segment, and its parts. */
export const hitch = z.object({
  at_s: z.number(),
  ms: z.number(),
  process_ms: z.number(),
  physics_ms: z.number(),
  draw_ms: z.number(),
})

/** A segment measured in one run: its values, slowest hitches first, and what Godot logged. */
export type Measured = Readonly<{
  frames: number
  values: Values
  hitches: readonly z.infer<typeof hitch>[]
  log: readonly Logged[]
}>

const rounded = (value: number): number => Number(value.toFixed(decimals))
const ms = (microseconds: number): number => rounded(microseconds / 1000)
const sum = (values: readonly number[]): number => values.reduce((total, each) => total + each, 0)
const mean = (values: readonly number[]): number => sum(values) / values.length

const isWarning = (each: Logged): boolean => each.line.startsWith('WARNING:')

function hitchesOf(clip: RawClip): z.infer<typeof hitch>[] {
  let began = 0
  const all = clip.frames.map((frame, index) => {
    const at = began
    began += frame
    return {
      at_s: rounded(at / 1e6),
      ms: ms(frame),
      process_ms: ms(valueAt(clip.process, index)),
      physics_ms: ms(valueAt(clip.physics, index)),
      draw_ms: ms(valueAt(clip.draw, index)),
    }
  })
  return all.filter((each) => each.ms > 1000 / 30).toSorted((a, b) => b.ms - a.ms)
}

const unknownOnly = (log: readonly Logged[], known: KnownErrors): Logged[] =>
  log.filter((each) => !isKnownError(each.line, known))

function countLog(log: readonly Logged[]): { errors: number; warnings: number } {
  const warnings = sum(log.filter((each) => isWarning(each)).map((each) => each.count))
  return { errors: sum(log.map((each) => each.count)) - warnings, warnings }
}

/**
 * One segment of one run in numbers.
 * @param clip - What the runner recorded.
 * @param known - The project's engine.knownErrors, which don't count.
 * @returns Its values, hitches and log.
 */
export function measureClip(clip: RawClip, known: KnownErrors): Measured {
  const sorted = clip.frames.toSorted((a, b) => a - b)
  const share = (part: number) => ms(valueAt(sorted, Math.ceil(part * sorted.length) - 1))
  const hitches = hitchesOf(clip)
  const log = unknownOnly(clip.log, known)
  const { errors, warnings } = countLog(log)
  return {
    frames: clip.frames.length,
    values: {
      mean_ms: ms(mean(clip.frames)),
      p95_ms: share(0.95),
      p99_ms: share(0.99),
      max_ms: share(1),
      over_33: hitches.length,
      over_50: hitches.filter((each) => each.ms > 50).length,
      process_ms: ms(mean(clip.process)),
      physics_ms: ms(mean(clip.physics)),
      draw_ms: ms(mean(clip.draw)),
      render_cpu_ms: rounded(clip.render_cpu_ms),
      // A driver with no timestamps (Godot's Metal) reads 0, which no drawn frame costs.
      gpu_ms: clip.gpu_ms > 0 ? rounded(clip.gpu_ms) : null,
      draw_calls: Math.round(clip.draw_calls),
      objects: Math.round(clip.objects),
      primitives: Math.round(clip.primitives),
      pipelines: clip.pipelines,
      errors,
      warnings,
    },
    hitches: hitches.slice(0, keptHitches),
    log,
  }
}

/**
 * One run in numbers.
 * @param run - What the runner recorded.
 * @param known - The project's engine.knownErrors, which don't count.
 * @returns Its segments, and what it logged outside them.
 */
export const measureRun = (
  run: Pick<z.infer<typeof rawRun>, 'clips' | 'outside'>,
  known: KnownErrors,
): { clips: Measured[]; outside: Logged[] } => ({
  clips: run.clips.map((clip) => measureClip(clip, known)),
  outside: unknownOnly(run.outside, known),
})

const reading = z.object({ median: z.number(), runs: z.array(z.number()).min(1) }).nullable()

/** A metric over the runs: the median and each run's value, or null when not measured. */
export type Reading = Readonly<z.infer<typeof reading>>

/** A reading for each metric. */
export const readings = z.record(z.enum(metrics), reading)

/** A segment's readings. */
export type Readings = Readonly<z.infer<typeof readings>>

function median(values: readonly number[]): number {
  const sorted = values.toSorted((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  const upper = valueAt(sorted, middle)
  return sorted.length % 2 === 1 ? upper : rounded((valueAt(sorted, middle - 1) + upper) / 2)
}

/**
 * Several runs of a segment as one reading for each metric.
 * @param runs - Each run's values.
 * @returns The readings; one is null when any run could not measure it.
 */
export function mergeRuns(runs: readonly Values[]): Readings {
  const read = (metric: Metric): Reading => {
    const values = runs.map((run) => run[metric]).filter((value) => value !== null)
    return values.length < runs.length ? null : { median: median(values), runs: values }
  }
  return readings.parse(Object.fromEntries(metrics.map((metric) => [metric, read(metric)])))
}
