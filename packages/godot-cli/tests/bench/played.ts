// A bench's runs made up for the tests, as gd/bench.gd's would come out.
import { measureRun, type Logged, type RawClip, type Values } from '../../src/bench/measure.ts'
import type { Played } from '../../src/bench/report.ts'

/**
 * A segment as gd/bench.gd writes it on macOS: 1 ms of process and 2 of drawing a frame, and no
 * GPU time. A frame over 33.3 ms spent all but 10 ms of it drawing.
 * @param frames - Each frame's whole time, in microseconds.
 * @param more - What else differs.
 * @returns The segment.
 */
export const rawFrames = (frames: readonly number[], more: Partial<RawClip> = {}): RawClip => ({
  frames: [...frames],
  process: frames.map(() => 1000),
  physics: frames.map(() => 0),
  draw: frames.map((frame) => (frame > 33_333 ? frame - 10_000 : 2000)),
  render_cpu_ms: 0.5,
  gpu_ms: 0,
  draw_calls: 12,
  objects: 10,
  primitives: 100,
  pipelines: 0,
  log: [],
  ...more,
})

/**
 * One run of a bench.
 * @param clips - Its segments.
 * @param outside - What Godot logged outside them.
 * @returns The run.
 */
export const played = (clips: readonly RawClip[], outside: readonly Logged[] = []): Played => ({
  renderer: 'metal forward_plus on Apple; asked for gpu',
  engine: '4.7.2-stable',
  load: 2,
  cores: 8,
  ...measureRun({ clips: [...clips], outside: [...outside] }, []),
})

/**
 * A run's values, each 1 unless given.
 * @param given - The values that differ.
 * @returns The values.
 */
export const valuesOf = (given: Partial<Values>): Values => ({
  mean_ms: 1,
  p95_ms: 1,
  p99_ms: 1,
  max_ms: 1,
  over_33: 1,
  over_50: 1,
  process_ms: 1,
  physics_ms: 1,
  draw_ms: 1,
  render_cpu_ms: 1,
  gpu_ms: 1,
  draw_calls: 1,
  objects: 1,
  primitives: 1,
  pipelines: 1,
  errors: 1,
  warnings: 1,
  ...given,
})
