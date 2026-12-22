// The bench's report.json: what was benched and on what, and each segment's numbers over the runs.
import { z } from 'zod'

import { valueAt } from '../core/narrow.ts'
import { targets, type BenchFile } from './bench-file.ts'
import { checkTargets, check } from './targets.ts'
import {
  hitch,
  includes,
  logged,
  mergeRuns,
  readings,
  type Logged,
  type Measured,
} from './measure.ts'

const segment = z.object({
  name: z.string(),
  frames: z.array(z.number()),
  numbers: readings,
  hitches: z.array(hitch.extend({ run: z.number() })),
  log: z.array(logged),
})

/** A segment's part of a report. */
export type SegmentReport = Readonly<z.infer<typeof segment>>

/** What report.json holds. */
export const reportSchema = z.object({
  bench: z
    .record(z.string(), z.unknown())
    .describe('What was played; two reports compare only when it is the same.'),
  renderer: z.string(),
  engine: z.string(),
  runs: z.number(),
  cores: z.number(),
  load: z.array(z.number()),
  includes: z.record(z.string(), z.string()),
  targets,
  checks: z.array(check),
  segments: z.array(segment),
  outside: z.array(logged),
})

/** A bench's report. */
export type Report = Readonly<z.infer<typeof reportSchema>>

/** One run: how it drew, the machine's cores and its load average as it ended, and what it measured. */
export type Played = Readonly<{
  renderer: string
  engine: string
  load: number
  cores: number
  clips: readonly Measured[]
  outside: readonly Logged[]
}>

/**
 * Several runs' logs as one, each line once with its count over all of them.
 * @param logs - The logs.
 * @returns The one log, the most frequent line first.
 */
function mergeLogs(logs: readonly (readonly Logged[])[]): Logged[] {
  const counts = new Map<string, number>()
  for (const { line, count } of logs.flat()) counts.set(line, (counts.get(line) ?? 0) + count)
  return [...counts].map(([line, count]) => ({ line, count })).toSorted((a, b) => b.count - a.count)
}

/**
 * The report of a bench's runs.
 * @param played - The bench file as played, the frame's size and the clips' names.
 * @param runs - What each run measured, its clips in the names' order.
 * @returns The report.
 */
export function reportOf(
  played: Readonly<{
    file: BenchFile
    size: readonly number[]
    clips: readonly string[]
  }>,
  runs: readonly Played[],
): Report {
  const { $schema: _, targets: asked, ...bench } = played.file
  const segments = played.clips.map((name, index): SegmentReport => {
    const measured = runs.map((run) => valueAt(run.clips, index))
    return {
      name,
      frames: measured.map((each) => each.frames),
      numbers: mergeRuns(measured.map((each) => each.values)),
      hitches: measured.flatMap((each, run) =>
        each.hitches.map((one) => ({ run: run + 1, ...one })),
      ),
      log: mergeLogs(measured.map((each) => each.log)),
    }
  })
  const first = valueAt(runs, 0)
  return {
    bench: { ...bench, size: played.size },
    renderer: first.renderer,
    engine: first.engine,
    runs: runs.length,
    cores: first.cores,
    load: runs.map((run) => run.load),
    includes,
    targets: asked,
    checks: checkTargets(segments, asked),
    segments,
    outside: mergeLogs(runs.map((run) => run.outside)),
  }
}
