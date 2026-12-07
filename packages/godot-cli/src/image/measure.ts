// The image commands' measurements of a box of pixels: its colour (image stats) and how it changed
// between two images (image diff), and the heatmap that shows where.
import type { Box } from './box.ts'
import { luma, type Raster } from './raster.ts'

/** A colour's channels and its luma, each 0-255. */
export type Colour = Readonly<{ r: number; g: number; b: number; luma: number }>

/** What image stats gives for a region. */
export type RegionStats = Readonly<{
  pixels: number
  mean: Colour
  median: Colour
  /** The luma's standard deviation: near 0 for a flat region. */
  spread: number
  /** Pixels whose luma is at least the hot threshold. */
  hot: number
  /** The brightest pixel by luma, the first in reading order on a tie. */
  peak: Readonly<{ x: number; y: number; luma: number }>
}>

/** What image diff gives for a region: B's colour less A's, and the pixels that changed. */
export type RegionDiff = Readonly<{
  pixels: number
  meanA: Colour
  meanB: Colour
  /** The mean of B less the mean of A, per channel and luma. */
  delta: Colour
  /** The mean over pixels of the largest channel's absolute change. */
  meanChange: number
  maxChange: number
  /** Pixels whose largest channel changed by more than the threshold. */
  changed: number
}>

const round = (value: number) => Math.round(value * 10) / 10
const colour = (r: number, g: number, b: number): Colour => ({
  r: round(r),
  g: round(g),
  b: round(b),
  luma: round(luma(r, g, b)),
})

/**
 * Each pixel offset into the raster's data inside the box, row by row.
 * @yields The pixel's offset, column and row.
 */
function* offsets(raster: Raster, box: Box): Generator<readonly [number, number, number]> {
  for (let y = box.y0; y < box.y1; y++)
    for (let x = box.x0; x < box.x1; x++) yield [(y * raster.width + x) * 3, x, y]
}

/** The value half the counts lie at or below, from a 256-bin histogram. */
function histogramMedian(counts: Readonly<Uint32Array>, total: number): number {
  let seen = 0
  for (const [value, count] of counts.entries()) {
    seen += count
    if (seen * 2 >= total) return value
  }
  return 255
}

/** The pixel at a data offset as its r, g, b and luma. */
function levels(raster: Raster, at: number): readonly number[] {
  const [r = 0, g = 0, b = 0] = raster.data.subarray(at, at + 3)
  return [r, g, b, luma(r, g, b)]
}

/**
 * Running totals over a region's pixels, per channel in r, g, b, luma order: `add` folds in a
 * pixel's levels, `stats` reads the region's stats out; `hot` is the hot luma threshold.
 */
function regionTally(box: Box, hot: number) {
  const sums = [0, 0, 0, 0]
  const histograms = [0, 1, 2, 3].map(() => new Uint32Array(256))
  let squares = 0
  let hotCount = 0
  let peak = { x: box.x0, y: box.y0, luma: -1 }
  const add = (x: number, y: number, pixel: readonly number[]) => {
    for (const [channel, level] of pixel.entries()) {
      sums[channel] = (sums[channel] ?? 0) + level
      const bins = histograms[channel] ?? new Uint32Array(256)
      bins[Math.round(level)] = (bins[Math.round(level)] ?? 0) + 1
    }
    const value = pixel[3] ?? 0
    squares += value * value
    if (value >= hot) hotCount++
    if (value > peak.luma) peak = { x, y, luma: value }
  }
  const stats = (): RegionStats => {
    const pixels = (box.x1 - box.x0) * (box.y1 - box.y0)
    const [r = 0, g = 0, b = 0, l = 0] = sums.map((sum) => sum / pixels)
    const [mr = 0, mg = 0, mb = 0, ml = 0] = histograms.map((bins) => histogramMedian(bins, pixels))
    return {
      pixels,
      mean: colour(r, g, b),
      median: { r: mr, g: mg, b: mb, luma: ml },
      spread: round(Math.sqrt(Math.max(0, squares / pixels - l ** 2))),
      hot: hotCount,
      peak: { ...peak, luma: round(peak.luma) },
    }
  }
  return { add, stats }
}

/** A region's mean and median colour, luma spread, hot pixels and brightest point. */
export function regionStats(raster: Raster, box: Box, hot: number): RegionStats {
  const tally = regionTally(box, hot)
  for (const [at, x, y] of offsets(raster, box)) tally.add(x, y, levels(raster, at))
  return tally.stats()
}

/** The largest absolute change of a pixel's three channels between A and B. */
function change(a: Raster, b: Raster, at: number): number {
  return Math.max(
    Math.abs((a.data[at] ?? 0) - (b.data[at] ?? 0)),
    Math.abs((a.data[at + 1] ?? 0) - (b.data[at + 1] ?? 0)),
    Math.abs((a.data[at + 2] ?? 0) - (b.data[at + 2] ?? 0)),
  )
}

/** How a region changed from A to B, two rasters of one size. */
export function regionDiff(
  images: Readonly<{ a: Raster; b: Raster }>,
  box: Box,
  threshold: number,
): RegionDiff {
  const { a, b } = images
  const sums = [0, 0, 0, 0, 0, 0]
  let total = 0
  let most = 0
  let changed = 0
  for (const [at] of offsets(a, box)) {
    for (let channel = 0; channel < 3; channel++) {
      sums[channel] = (sums[channel] ?? 0) + (a.data[at + channel] ?? 0)
      sums[channel + 3] = (sums[channel + 3] ?? 0) + (b.data[at + channel] ?? 0)
    }
    const step = change(a, b, at)
    total += step
    most = Math.max(most, step)
    if (step > threshold) changed++
  }
  const pixels = (box.x1 - box.x0) * (box.y1 - box.y0)
  const [ar = 0, ag = 0, ab = 0, br = 0, bg = 0, bb = 0] = sums.map((sum) => sum / pixels)
  const meanA = colour(ar, ag, ab)
  const meanB = colour(br, bg, bb)
  return {
    pixels,
    meanA,
    meanB,
    delta: colour(br - ar, bg - ag, bb - ab),
    meanChange: round(total / pixels),
    maxChange: most,
    changed,
  }
}

/** Draws the box's one-pixel outline in cyan. */
function outline(data: Buffer, width: number, box: Box): void {
  const paint = (x: number, y: number) => {
    data.set([0, 255, 255], (y * width + x) * 3)
  }
  for (let x = box.x0; x < box.x1; x++) {
    paint(x, box.y0)
    paint(x, box.y1 - 1)
  }
  for (let y = box.y0; y < box.y1; y++) {
    paint(box.x0, y)
    paint(box.x1 - 1, y)
  }
}

/**
 * Where A and B differ: A's luma dimmed to grey, each changed pixel tinted red, then yellow as its
 * change nears full scale, and each region outlined in cyan.
 */
export function heatmap(images: Readonly<{ a: Raster; b: Raster }>, boxes: readonly Box[]): Raster {
  const { a, b } = images
  const data = Buffer.alloc(a.data.byteLength)
  for (let at = 0; at < data.byteLength; at += 3) {
    const base = 0.35 * luma(a.data[at] ?? 0, a.data[at + 1] ?? 0, a.data[at + 2] ?? 0)
    const step = change(a, b, at)
    // Red reaches full at a change of 64, then green climbs to yellow by 255.
    const red = Math.min(1, step / 64)
    const yellow = Math.max(0, (step - 64) / 191)
    data.set(
      [base + (255 - base) * red, base * (1 - red) + 255 * yellow, base * (1 - red)].map((level) =>
        Math.round(level),
      ),
      at,
    )
  }
  for (const box of boxes) outline(data, a.width, box)
  return { width: a.width, height: a.height, data }
}
