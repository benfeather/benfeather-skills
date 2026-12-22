// The bench's report in the lines an agent reads first: the verdict, each segment's numbers, the
// worst hitches, the targets not met and what Godot logged.
import type { Metric, Reading } from './measure.ts'
import type { Report, SegmentReport } from './report.ts'
import { verdictOf, type Check } from './targets.ts'

/** Hitches and logged lines told for each segment; report.json holds the rest. */
const shown = 3

/** A report in lines. */
export interface Described {
  readonly result: string
  readonly renderer: string
  readonly machine: string
  readonly segments: readonly string[]
  readonly targets: readonly string[]
  readonly hitches: readonly string[]
  readonly logged: readonly string[]
}

/**
 * A reading's median, with its runs' spread when they differ.
 * @param reading - The reading.
 * @returns `8.1 (8-8.3)`, or `not measured`.
 */
export function describeReading(reading: Reading | undefined): string {
  if (reading === undefined || reading === null) return 'not measured'
  const [low, high] = [Math.min(...reading.runs), Math.max(...reading.runs)]
  return low === high ? `${reading.median}` : `${reading.median} (${low}-${high})`
}

function describeSegment(segment: SegmentReport): string {
  const read = (metric: Metric) => describeReading(segment.numbers[metric])
  return [
    `${segment.name}: mean ${read('mean_ms')}, p95 ${read('p95_ms')}, p99 ${read('p99_ms')}, max ${read('max_ms')} ms`,
    `${read('over_33')} frames over 33 ms, ${read('over_50')} over 50, of ${Math.min(...segment.frames)}-${Math.max(...segment.frames)}`,
    `process ${read('process_ms')}, physics ${read('physics_ms')}, draw ${read('draw_ms')} of which render CPU ${read('render_cpu_ms')}, GPU ${read('gpu_ms')}`,
    `${read('draw_calls')} draw calls, ${read('objects')} objects, ${read('primitives')} primitives`,
    `${read('pipelines')} pipelines compiled`,
    `${read('errors')} errors, ${read('warnings')} warnings`,
  ].join('; ')
}

function describeHitches({ name, hitches }: SegmentReport): string[] {
  return hitches
    .toSorted((a, b) => b.ms - a.ms)
    .slice(0, shown)
    .map((hitch) => {
      const parts = [
        ['process', hitch.process_ms],
        ['physics', hitch.physics_ms],
        ['draw', hitch.draw_ms],
      ] as const
      const [part, ms] = parts.reduce((most, each) => (each[1] > most[1] ? each : most))
      return `${name} at ${hitch.at_s} s of run ${hitch.run}: ${hitch.ms} ms, of which ${part} ${ms}`
    })
}

/**
 * The verdict on the targets, in words.
 * @param checks - Each target's check.
 * @returns The words.
 */
export function describeVerdict(checks: readonly Check[]): string {
  const verdict = verdictOf(checks)
  if (checks.length === 0) return verdict
  const met = checks.filter((each) => each.verdict === 'pass').length
  return `${verdict}: ${met} of ${checks.length} targets met`
}

const outcomes: Readonly<Record<Check['verdict'], string>> = {
  pass: 'met',
  fail: 'missed',
  close: 'too close to call, as the runs fall on both sides',
  unmeasured: 'no verdict',
}

/**
 * A line for each target not met.
 * @param report - The report.
 * @param checks - Its checks.
 * @returns The lines.
 */
export const describeChecks = (report: Report, checks: readonly Check[]): string[] =>
  checks
    .filter((each) => each.verdict !== 'pass')
    .map((each) => {
      const segment = report.segments.find((one) => one.name === each.segment)
      return `${each.segment} ${each.metric} <= ${each.target}: ${outcomes[each.verdict]} (${describeReading(segment?.numbers[each.metric])})`
    })

/**
 * The report in lines.
 * @param report - The report.
 * @returns The lines.
 */
export function describeReport(report: Report): Described {
  const logs = [...report.segments, { name: 'outside the segments', log: report.outside }]
  return {
    result: describeVerdict(report.checks),
    renderer: report.renderer,
    machine: `load average ${report.load.join(', ')} after each of ${report.runs} runs, on ${report.cores} cores`,
    segments: report.segments.map((segment) => describeSegment(segment)),
    targets: describeChecks(report, report.checks),
    hitches: report.segments.flatMap((segment) => describeHitches(segment)),
    logged: logs.flatMap(({ name, log }) =>
      log
        .slice(0, shown)
        .map(({ line, count }) => `${name}: ${line} (${count} times in ${report.runs} runs)`),
    ),
  }
}
