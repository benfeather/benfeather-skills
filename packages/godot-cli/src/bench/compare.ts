// The scene bench compare command: two reports of one bench, before and after a change, and which
// numbers the change moved by more than the runs' own noise.
import { ToolError } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { define, type Context } from '../core/operations.ts'
import { readCaptureFile } from '../scene/capture-file.ts'
import { metrics, type Metric, type Reading, type Readings } from './measure.ts'
import { reportSchema, type Report } from './report.ts'
import { describeChecks, describeReading, describeVerdict } from './report-text.ts'

/**
 * Runs each side needs. Two sides of one unchanged scene fall wholly apart by chance in 1 pair of
 * 10 with 3 runs each, and in 1 of 35 with 4.
 */
const fewestRuns = 4
/** A time's change under this, in milliseconds, is no change: a busier CPU alone moves it by 0.1. */
const smallestMs = 0.2
/** Load averages this much of the cores apart are two different machines to a frame time. */
const loadApart = 0.25

/** The metrics told for every segment, changed or not. */
const headline = ['mean_ms', 'p95_ms', 'p99_ms', 'max_ms'] as const

const spread = (runs: readonly number[]): number => Math.max(...runs) - Math.min(...runs)

type Measured = NonNullable<Reading>
/** One metric of one segment, on both sides. */
type Pair = Readonly<{ segment: string; metric: Metric; before: Reading; after: Reading }>
/** A pair the change moved. */
type Change = Pair & Readonly<{ before: Measured; after: Measured }>

/**
 * Whether a metric moved by more than noise: every run of one side is beyond every run of the
 * other, and the medians are further apart than the runs of either side are.
 * @param metric - The metric.
 * @param before - Its reading before the change.
 * @param after - Its reading after it.
 * @returns Whether it changed.
 */
function moved(metric: Metric, before: Measured, after: Measured): boolean {
  const apart =
    Math.min(...after.runs) > Math.max(...before.runs) ||
    Math.max(...after.runs) < Math.min(...before.runs)
  const noise = Math.max(spread(before.runs), spread(after.runs))
  const least = metric.endsWith('_ms') ? Math.max(noise, smallestMs) : noise
  return apart && Math.abs(after.median - before.median) > least
}

const isChange = (pair: Pair): pair is Change =>
  pair.before !== null && pair.after !== null && moved(pair.metric, pair.before, pair.after)

const isBetter = (change: Change): boolean => change.after.median < change.before.median

const sides = ({ before, after }: Pair): string =>
  `${describeReading(before)} -> ${describeReading(after)}`

function describeChange(change: Change): string {
  const [was, is] = [change.before.median, change.after.median]
  const by = was === 0 ? '' : ` by ${Number(((Math.abs(is - was) / was) * 100).toFixed(1))}%`
  return `${change.segment} ${change.metric}: ${sides(change)}, ${isBetter(change) ? 'better' : 'worse'}${by}`
}

const describePair = (pair: Pair): string =>
  `${pair.metric} ${sides(pair)}${isChange(pair) ? '' : ' (noise)'}`

/** What scene bench compare reports. */
export interface CompareData {
  readonly result: string
  readonly changed: readonly string[]
  readonly segments: readonly string[]
  readonly targets: readonly string[]
  readonly unmeasured: readonly string[]
  readonly load: string
  readonly notes: readonly string[]
}

function requireAlike(before: Report, after: Report): void {
  for (const key of new Set([...Object.keys(before.bench), ...Object.keys(after.bench)])) {
    const [was, is] = [JSON.stringify(before.bench[key]), JSON.stringify(after.bench[key])]
    if (was !== is)
      throw new ToolError(
        'INVALID_ARGUMENT',
        `The reports differ in ${key} (${was} and ${is}), so their numbers can't be compared: bench both sides alike.`,
      )
  }
  const runs = Math.min(before.runs, after.runs)
  if (runs < fewestRuns)
    throw new ToolError(
      'INVALID_ARGUMENT',
      `Each report needs at least ${fewestRuns} runs, and one has ${runs}: with fewer, noise alone often looks like a change. Bench again with --runs 5.`,
    )
}

function pairsOf(before: Report, after: Report): Pair[] {
  const readings = new Map<string, Readings>(
    before.segments.map((each) => [each.name, each.numbers]),
  )
  return after.segments.flatMap(({ name, numbers }) =>
    metrics.map((metric) => ({
      segment: name,
      metric,
      before: readings.get(name)?.[metric] ?? null,
      after: numbers[metric] ?? null,
    })),
  )
}

function describeUnmeasured(pairs: readonly Pair[]): string[] {
  const lines = pairs
    .filter((pair) => pair.before === null || pair.after === null)
    .map((pair) =>
      pair.before === pair.after
        ? `${pair.metric}, on both sides`
        : `${pair.segment} ${pair.metric}: ${sides(pair)}`,
    )
  return [...new Set(lines)]
}

const meanLoad = ({ load }: Report): number =>
  load.reduce((sum, each) => sum + each, 0) / load.length

function loadNote(before: Report, after: Report): string[] {
  const [was, is] = [meanLoad(before), meanLoad(after)]
  if (Math.abs(is - was) <= loadApart * after.cores) return []
  return [
    `The machine was busier ${is > was ? 'after' : 'before'} (load average ${was.toFixed(1)} -> ${is.toFixed(1)} on ${after.cores} cores), which the runs' noise can't show: bench both sides again, one after the other, before trusting a changed time.`,
  ]
}

/**
 * Compares two reports.
 * @param before - The report before the change.
 * @param after - The report after it, whose targets are judged.
 * @returns What the change moved, and whether the targets are met.
 * @throws ToolError INVALID_ARGUMENT when the reports bench different things or have too few runs.
 */
export function compareReports(before: Report, after: Report): CompareData {
  requireAlike(before, after)
  const pairs = pairsOf(before, after)
  const changes = pairs.filter((pair) => isChange(pair))
  const better = changes.filter((change) => isBetter(change)).length
  const tally =
    changes.length === 0
      ? "unchanged: no difference stands clear of the runs' noise"
      : `${better} better, ${changes.length - better} worse, the rest within noise`
  return {
    result: `${tally}; targets ${describeVerdict(after.checks)}`,
    changed: changes.map((change) => describeChange(change)),
    segments: after.segments.map(
      ({ name }) =>
        `${name}: ${pairs
          .filter((pair) => pair.segment === name && headline.some((one) => one === pair.metric))
          .map((pair) => describePair(pair))
          .join('; ')}`,
    ),
    targets: describeChecks(after, after.checks),
    unmeasured: describeUnmeasured(pairs),
    load: `${before.load.join(', ')} before, ${after.load.join(', ')} after, on ${after.cores} cores`,
    notes: [
      ...(['renderer', 'engine'] as const)
        .filter((key) => before[key] !== after[key])
        .map((key) => `The ${key} differs: ${before[key]} -> ${after[key]}.`),
      ...loadNote(before, after),
    ],
  }
}

const readReport = (ctx: Context, path: string) => readCaptureFile(ctx, path, reportSchema)

define({
  name: 'scene bench compare',
  description:
    "Compare two scene bench reports of one bench, before and after a change: which numbers got better or worse, each segment's frame times, and whether the later report meets the targets it was benched with. A number changed only when every run of one side is beyond every run of the other, and the medians differ by more than either side's runs do (and a time by over 0.2 ms); anything less is noise, and said to be. Each report needs at least 4 runs, and both the same bench file (targets aside) and resolution; another renderer or engine is noted. The runs' noise can't show that the machine was busier for one whole side, so notes says when the load averages were far apart: bench both sides again then. A worse number or a missed target is a result, not a failure.",
  schema: z
    .object({
      before: z.string().describe("The earlier bench's report.json, in the project."),
      after: z.string().describe("The later bench's report.json, in the project."),
    })
    .strict(),
  positional: ['before', 'after'],
  handler: (ctx, input): CompareData =>
    compareReports(readReport(ctx, input.before), readReport(ctx, input.after)),
})
