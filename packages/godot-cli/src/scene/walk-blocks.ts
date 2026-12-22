// The block grid scene walk's detectors measure on: an image's luma, averaged or differenced over
// square blocks, and the region a set of flagged blocks covers.

import { valueAt } from '../core/narrow.ts'

/** A luma plane: width by height values, 0-255, row by row from the top left. */
export type Plane = Readonly<{ width: number; height: number; values: Float32Array }>

/** A grid of per-block values over a plane, row by row. */
export type Grid = Readonly<{ columns: number; rows: number; block: number; values: Float32Array }>

/** A region of the frame, each edge a fraction 0-1 of its width or height. */
export type Region = Readonly<{ x0: number; y0: number; x1: number; y1: number }>

/**
 * The luma plane of RGB bytes (Rec. 709 on the sRGB bytes, as image stats measures it).
 * @param raster - The pixels, RGB triples (or RGBA, with channels 4).
 * @param raster.width - Its width.
 * @param raster.height - Its height.
 * @param raster.data - Its bytes.
 * @param channels - Bytes per pixel.
 * @returns The plane.
 */
export function lumaPlane(
  raster: Readonly<{ width: number; height: number; data: Uint8Array }>,
  channels = 3,
): Plane {
  const values = new Float32Array(raster.width * raster.height)
  for (let pixel = 0; pixel < values.length; pixel += 1) {
    const at = pixel * channels
    values[pixel] =
      0.2126 * valueAt(raster.data, at) +
      0.7152 * valueAt(raster.data, at + 1) +
      0.0722 * valueAt(raster.data, at + 2)
  }
  return { width: raster.width, height: raster.height, values }
}

/**
 * Visits a block's pixels, row by row.
 * @param size - The plane's width and height.
 * @param size.width - Its width.
 * @param size.height - Its height.
 * @param block - The block's side in pixels.
 * @param cell - The block, by its index in the grid.
 * @param visit - Given each pixel's index.
 */
function eachPixel(
  size: Readonly<{ width: number; height: number }>,
  block: number,
  cell: number,
  visit: (pixel: number) => void,
): void {
  const columns = Math.ceil(size.width / block)
  const [left, top] = [(cell % columns) * block, Math.floor(cell / columns) * block]
  const [right, bottom] = [Math.min(size.width, left + block), Math.min(size.height, top + block)]
  for (let y = top; y < bottom; y += 1)
    for (let x = left; x < right; x += 1) visit(y * size.width + x)
}

/**
 * Each block's mean of `value(pixel)` over the pixels where `counted(pixel)` holds; NaN for a block
 * with none counted. Edge blocks cover what is left.
 * @param size - The plane's width and height.
 * @param size.width - Its width.
 * @param size.height - Its height.
 * @param block - The block's side in pixels.
 * @param value - A pixel's value, by its index.
 * @param counted - Whether a pixel counts; all do unless given.
 * @returns The grid.
 */
export function blockMeans(
  size: Readonly<{ width: number; height: number }>,
  block: number,
  value: (pixel: number) => number,
  counted: (pixel: number) => boolean = () => true,
): Grid {
  const columns = Math.ceil(size.width / block)
  const rows = Math.ceil(size.height / block)
  const values = new Float32Array(columns * rows)
  for (let cell = 0; cell < values.length; cell += 1) {
    let [sum, count] = [0, 0]
    eachPixel(size, block, cell, (pixel) => {
      if (!counted(pixel)) return
      sum += value(pixel)
      count += 1
    })
    values[cell] = count === 0 ? Number.NaN : sum / count
  }
  return { columns, rows, block, values }
}

/**
 * One block's mean of `value(x, y)` over its pixels, as blockMeans divides a plane into blocks.
 * @param size - The plane's width and height.
 * @param size.width - Its width.
 * @param size.height - Its height.
 * @param block - The block's side in pixels.
 * @param cell - The block.
 * @param value - A pixel's value, by its column and row.
 * @returns The mean.
 */
export function cellMean(
  size: Readonly<{ width: number; height: number }>,
  block: number,
  cell: number,
  value: (x: number, y: number) => number,
): number {
  const columns = Math.ceil(size.width / block)
  const [left, top] = [(cell % columns) * block, Math.floor(cell / columns) * block]
  const [right, bottom] = [Math.min(size.width, left + block), Math.min(size.height, top + block)]
  let sum = 0
  for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += 1) sum += value(x, y)
  return sum / ((right - left) * (bottom - top))
}

/**
 * Each block's mean absolute luma difference between two planes of one size.
 * @param a - One plane.
 * @param b - The other.
 * @param block - The block's side in pixels.
 * @returns The grid.
 */
export const differenceGrid = (a: Plane, b: Plane, block: number): Grid =>
  blockMeans(a, block, (pixel) => Math.abs(valueAt(a.values, pixel) - valueAt(b.values, pixel)))

/**
 * The region the given blocks of a grid cover together, as fractions of the frame.
 * @param grid - The grid's shape.
 * @param cells - The blocks, by index; at least one.
 * @returns The bounding region.
 */
export function regionOf(grid: Pick<Grid, 'columns' | 'rows'>, cells: readonly number[]): Region {
  const xs = cells.map((cell) => cell % grid.columns)
  const ys = cells.map((cell) => Math.floor(cell / grid.columns))
  return {
    x0: Math.min(...xs) / grid.columns,
    y0: Math.min(...ys) / grid.rows,
    x1: (Math.max(...xs) + 1) / grid.columns,
    y1: (Math.max(...ys) + 1) / grid.rows,
  }
}

/**
 * The indices of a grid's blocks whose value passes `test`; NaN blocks never do.
 * @param grid - The grid.
 * @param test - Whether a block flags.
 * @returns The flagged blocks.
 */
export function flagged(grid: Grid, test: (value: number, cell: number) => boolean): number[] {
  const cells: number[] = []
  grid.values.forEach((value, cell) => {
    if (!Number.isNaN(value) && test(value, cell)) cells.push(cell)
  })
  return cells
}

/**
 * The elevation, in degrees above the horizon, of the ray through the middle of each pixel row of
 * an upright camera's frame (its middle column).
 * @param pitch - The camera's pitch in degrees.
 * @param fov - Its vertical field of view in degrees.
 * @param rows - The frame's rows.
 * @returns Each row's elevation, top row first.
 */
export function rowElevations(pitch: number, fov: number, rows: number): Float32Array {
  const tilt = (pitch * Math.PI) / 180
  const reach = Math.tan((fov * Math.PI) / 360)
  const elevations = new Float32Array(rows)
  for (let row = 0; row < rows; row += 1) {
    const up = (1 - (2 * (row + 0.5)) / rows) * reach
    const y = up * Math.cos(tilt) + Math.sin(tilt)
    const level = Math.cos(tilt) - up * Math.sin(tilt)
    elevations[row] = (Math.atan2(y, level) * 180) / Math.PI
  }
  return elevations
}
