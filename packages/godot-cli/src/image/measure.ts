// The image commands' measurements of a box of pixels: its colour (image stats) and how it changed
// between two images (image diff), and the heatmap that shows where.
import { present } from '../core/narrow.ts'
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
 * @param raster - The raster.
 * @param box - The box.
 * @yields The pixel's offset, column and row.
 */
function* offsets(raster: Raster, box: Box): Generator<readonly [number, number, number]> {
  for (let y = box.y0; y < box.y1; y++)
    for (let x = box.x0; x < box.x1; x++) yield [(y * raster.width + x) * 3, x, y]
}

/** A pixel's r, g, b and luma. */
type Levels = readonly [number, number, number, number]

/**
 * The pixel at a data offset as its r, g, b and luma.
 *
 * @param raster - The image.
 * @param at - The pixel's offset into its data.
 * @returns Its levels.
 */
function levels(raster: Raster, at: number): Levels {
  const r = raster.data.readUInt8(at)
  const g = raster.data.readUInt8(at + 1)
  const b = raster.data.readUInt8(at + 2)
  return [r, g, b, luma(r, g, b)]
}

/**
 * One channel's running sum and 256-bin histogram over a region's pixels.
 *
 * @returns Its `add`, which folds in a pixel's level, and the region's mean and median.
 */
function channelTally() {
  let sum = 0
  const bins = new Uint32Array(256)
  return {
    add: (level: number) => {
      sum += level
      const bin = Math.round(level)
      bins[bin] = present(bins[bin], 'a histogram bin') + 1
    },
    mean: (pixels: number) => sum / pixels,
    /**
     * The level half the pixels lie at or below.
     * @param pixels - The pixels.
     * @returns The level half the pixels lie at or below.
     */
    median: (pixels: number) => {
      let seen = 0
      return bins.findIndex((count) => {
        seen += count
        return seen * 2 >= pixels
      })
    },
  }
}

/**
 * Running totals over a region's pixels: `add` folds in a pixel's levels, `stats` reads the
 * region's stats out.
 *
 * @param box - The region.
 * @param hot - The hot luma threshold.
 * @returns The tally.
 */
function regionTally(box: Box, hot: number) {
  const [r, g, b, l] = [channelTally(), channelTally(), channelTally(), channelTally()] as const
  let squares = 0
  let hotCount = 0
  let peak = { x: box.x0, y: box.y0, luma: -1 }
  const add = (x: number, y: number, [red, green, blue, value]: Levels) => {
    r.add(red)
    g.add(green)
    b.add(blue)
    l.add(value)
    squares += value * value
    if (value >= hot) hotCount++
    if (value > peak.luma) peak = { x, y, luma: value }
  }
  const stats = (): RegionStats => {
    const pixels = (box.x1 - box.x0) * (box.y1 - box.y0)
    const median = { r: r.median(pixels), g: g.median(pixels), b: b.median(pixels) }
    return {
      pixels,
      mean: colour(r.mean(pixels), g.mean(pixels), b.mean(pixels)),
      median: { ...median, luma: l.median(pixels) },
      spread: round(Math.sqrt(Math.max(0, squares / pixels - l.mean(pixels) ** 2))),
      hot: hotCount,
      peak: { ...peak, luma: round(peak.luma) },
    }
  }
  return { add, stats }
}

/**
 * A region's mean and median colour, luma spread, hot pixels and brightest point.
 * @param raster - The raster.
 * @param box - The box.
 * @param hot - How hot.
 * @returns A region's mean and median colour, luma spread, hot pixels and brightest point.
 */
export function regionStats(raster: Raster, box: Box, hot: number): RegionStats {
  const tally = regionTally(box, hot)
  for (const [at, x, y] of offsets(raster, box)) tally.add(x, y, levels(raster, at))
  return tally.stats()
}

/**
 * The largest absolute change of a pixel's three channels between A and B.
 * @param a - The first.
 * @param b - The second.
 * @param at - Where it is.
 * @returns The largest absolute change of a pixel's three channels between A and B.
 */
function change(a: Raster, b: Raster, at: number): number {
  const [ar, ag, ab] = levels(a, at)
  const [br, bg, bb] = levels(b, at)
  return Math.max(Math.abs(ar - br), Math.abs(ag - bg), Math.abs(ab - bb))
}

/**
 * A running sum of a region's colours.
 *
 * @returns Its `add`, which folds in a pixel's levels, and the region's mean colour's channels.
 */
function colourSum() {
  const sum = { r: 0, g: 0, b: 0 }
  return {
    add: ([r, g, b]: Levels) => {
      sum.r += r
      sum.g += g
      sum.b += b
    },
    mean: (pixels: number) => ({ r: sum.r / pixels, g: sum.g / pixels, b: sum.b / pixels }),
  }
}

/**
 * How a region changed from A to B, two rasters of one size.
 * @param images - The images.
 * @param box - The box.
 * @param threshold - The threshold.
 * @returns How a region changed from A to B, two rasters of one size.
 */
export function regionDiff(
  images: Readonly<{ a: Raster; b: Raster }>,
  box: Box,
  threshold: number,
): RegionDiff {
  const { a, b } = images
  const [sumA, sumB] = [colourSum(), colourSum()]
  let total = 0
  let most = 0
  let changed = 0
  for (const [at] of offsets(a, box)) {
    sumA.add(levels(a, at))
    sumB.add(levels(b, at))
    const step = change(a, b, at)
    total += step
    most = Math.max(most, step)
    if (step > threshold) changed++
  }
  const pixels = (box.x1 - box.x0) * (box.y1 - box.y0)
  const inA = sumA.mean(pixels)
  const inB = sumB.mean(pixels)
  return {
    pixels,
    meanA: colour(inA.r, inA.g, inA.b),
    meanB: colour(inB.r, inB.g, inB.b),
    delta: colour(inB.r - inA.r, inB.g - inA.g, inB.b - inA.b),
    meanChange: round(total / pixels),
    maxChange: most,
    changed,
  }
}

/**
 * Draws the box's one-pixel outline in cyan.
 * @param data - The data.
 * @param width - The width.
 * @param box - The box.
 */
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
 * @param images - The images.
 * @param boxes - The boxes.
 * @returns Where A and B differ.
 */
export function heatmap(images: Readonly<{ a: Raster; b: Raster }>, boxes: readonly Box[]): Raster {
  const { a, b } = images
  const data = Buffer.alloc(a.data.byteLength)
  for (let at = 0; at < data.byteLength; at += 3) {
    const [, , , level] = levels(a, at)
    const base = 0.35 * level
    const step = change(a, b, at)
    // Red reaches full at a change of 64, then green climbs to yellow by 255.
    const red = Math.min(1, step / 64)
    const yellow = Math.max(0, (step - 64) / 191)
    data.set(
      [base + (255 - base) * red, base * (1 - red) + 255 * yellow, base * (1 - red)].map(
        (channel) => Math.round(channel),
      ),
      at,
    )
  }
  for (const box of boxes) outline(data, a.width, box)
  return { width: a.width, height: a.height, data }
}
