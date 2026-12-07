// Judging a trace CSV by numbers: each channel's range, and its spikes, the frames where its
// frame-to-frame change is far above its usual (median) change. Angle channels compare changes
// around the wrap, so 179° to -179° is a 2° step, not 358°.

const epsilon = 1e-6

/** One CSV column: its values per frame, and its wrap period (360, TAU) for angles, else 0. */
export interface Channel {
  readonly name: string
  readonly values: readonly number[]
  readonly wrap: number
}

/** A frame whose step in one channel is far above that channel's median step. */
export interface Spike {
  readonly frame: number
  readonly channel: string
  readonly step: number
  readonly median: number
}

/** The change from each frame to the next, the short way round for an angle. */
export function steps(channel: Channel): number[] {
  const found: number[] = []
  for (let index = 1; index < channel.values.length; index++) {
    const step = (channel.values[index] ?? Number.NaN) - (channel.values[index - 1] ?? Number.NaN)
    found.push(channel.wrap === 0 ? step : wrapped(step, channel.wrap))
  }
  return found
}

/** A step folded into [-wrap/2, wrap/2), as Python's floored modulo does. */
function wrapped(step: number, wrap: number): number {
  const shifted = step + wrap / 2
  return shifted - Math.floor(shifted / wrap) * wrap - wrap / 2
}

/** The median of `values`, or 0 when there are none. */
export function median(values: readonly number[]): number {
  if (values.length === 0) return 0
  const sorted = values.toSorted((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1
    ? (sorted[middle] ?? 0)
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2
}

const sizes = (channel: Channel) =>
  steps(channel)
    .filter((step) => Number.isFinite(step))
    .map((step) => Math.abs(step))

/** `name min max mean median |step|`. */
export function summary(channel: Channel): string {
  const finite = channel.values.filter((value) => Number.isFinite(value))
  if (finite.length === 0) return `${channel.name}  no numeric values`
  const mean = finite.reduce((sum, value) => sum + value, 0) / finite.length
  return `${channel.name}  min ${precision(Math.min(...finite), 4)}  max ${precision(Math.max(...finite), 4)}  mean ${precision(mean, 4)}  median |step| ${precision(median(sizes(channel)), 3)}`
}

/** The frame, channel, signed step and how far over the median it is. */
export function describeSpike(spike: Spike): string {
  const ratio =
    spike.median > 0 ? `${(Math.abs(spike.step) / spike.median).toFixed(0)}x` : 'from still'
  const sign = spike.step >= 0 ? '+' : ''
  return `frame ${spike.frame}  ${spike.channel}  step ${sign}${precision(spike.step, 4)} (${ratio} median |step| ${precision(spike.median, 3)})`
}

/** A number to `digits` significant digits, without trailing zeros (as %g). */
function precision(value: number, digits: number): string {
  if (!Number.isFinite(value)) return String(value)
  return String(Number(value.toPrecision(digits)))
}

/** The frame numbers and one channel per value column of a trace CSV. */
export function readTrace(
  text: string,
  wraps: Readonly<Record<string, number>>,
): { frames: number[]; channels: Channel[] } {
  const rows = text
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => line.split(','))
  const [header, ...body] = rows
  if (header === undefined) return { frames: [], channels: [] }
  return {
    frames: body.map((row) => Math.trunc(Number(row[0] ?? ''))),
    channels: header.slice(2).map((name, index) => ({
      name,
      values: body.map((row) => number(row[index + 2])),
      wrap: wraps[name] ?? 0,
    })),
  }
}

function number(text: string | undefined): number {
  if (text === undefined || text.trim() === '') return Number.NaN
  return Number(text)
}

/**
 * Steps above `factor` times their channel's median |step|; for a channel that is usually still
 * (median 0), any step at all. In frame order.
 */
export function spikes(
  frames: readonly number[],
  channels: readonly Channel[],
  factor: number,
): Spike[] {
  const found: Spike[] = []
  for (const channel of channels) {
    const all = steps(channel)
    const usual = median(sizes(channel))
    if (sizes(channel).length === 0) continue
    const limit = Math.max(factor * usual, epsilon)
    for (const [index, step] of all.entries())
      if (Number.isFinite(step) && Math.abs(step) > limit)
        found.push({
          frame: frames[index + 1] ?? index + 1,
          channel: channel.name,
          step,
          median: usual,
        })
  }
  return found.toSorted(
    (a, b) => a.frame - b.frame || (a.channel < b.channel ? -1 : a.channel > b.channel ? 1 : 0),
  )
}
