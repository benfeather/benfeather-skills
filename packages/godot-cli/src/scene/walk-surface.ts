// scene walk's detectors of a single frame: holes (no geometry below the horizon), black (covered
// but drawn near-black below it) and texture stretch (blocks of parallel streaks).
import { valueAt } from '../core/narrow.ts'
import { blockMeans, flagged, type Grid, type Plane } from './walk-blocks.ts'
import { detailBlock, finding, motionBlock, type Finding, type Tuning } from './walk-detect.ts'

/** A frame's geometry mask: per pixel, the alpha (0-255) of the unshaded geometry view. */
export type Mask = Readonly<{ width: number; height: number; alpha: Uint8Array }>

/**
 * Holes and black below the horizon: pixels at least holeMargin degrees below it where the geometry
 * mask shows nothing (the camera sees through the world), or where geometry is drawn near-black.
 * @param beauty - The frame's luma, at the mask's size.
 * @param mask - The frame's geometry mask.
 * @param elevations - Each row's elevation in degrees (rowElevations).
 * @param tuning - The thresholds.
 * @returns A hole finding scored by the percentage of counted pixels that are holes, and a black
 *   one scored likewise, each when its blocks flag the frame.
 */
export function holes(
  beauty: Plane,
  mask: Mask,
  elevations: Float32Array,
  tuning: Tuning,
): Finding[] {
  const counted = (pixel: number) =>
    valueAt(elevations, Math.floor(pixel / mask.width)) <= -tuning.holeMargin
  const empty = (pixel: number) => valueAt(mask.alpha, pixel) <= tuning.holeAlpha
  const dark = (pixel: number) => !empty(pixel) && valueAt(beauty.values, pixel) <= tuning.blackLuma
  const found: Finding[] = []
  const holeGrid = blockMeans(mask, motionBlock, (pixel) => (empty(pixel) ? 1 : 0), counted)
  const holeCells = flagged(holeGrid, (share) => share >= tuning.holeShare)
  if (holeCells.length >= tuning.holeBlocks)
    found.push(finding('hole', holeGrid, holeCells, percent(mask, counted, empty)))
  const blackGrid = blockMeans(mask, motionBlock, (pixel) => (dark(pixel) ? 1 : 0), counted)
  const blackCells = flagged(blackGrid, (share) => share >= tuning.blackShare)
  if (blackCells.length >= tuning.blackBlocks)
    found.push(finding('black', blackGrid, blackCells, percent(mask, counted, dark)))
  return found
}

function percent(
  size: Readonly<{ width: number; height: number }>,
  counted: (pixel: number) => boolean,
  hit: (pixel: number) => boolean,
): number {
  let total = 0
  let hits = 0
  for (let pixel = 0; pixel < size.width * size.height; pixel += 1)
    if (counted(pixel)) {
      total += 1
      if (hit(pixel)) hits += 1
    }
  return (100 * hits) / Math.max(total, 1)
}

/** Each block's gradient structure: how strongly its gradients run one way, which way, how hard. */
type Structure = Readonly<{
  coherence: Float32Array
  angle: Float32Array
  energy: Float32Array
  fill: Float32Array
}>

/**
 * Sobel gradients of a plane, zero on its border.
 * @param plane - The plane.
 * @returns The x and y gradient of each pixel.
 */
function sobel(plane: Plane): { gx: Float32Array; gy: Float32Array } {
  const { width, height, values } = plane
  const gx = new Float32Array(values.length)
  const gy = new Float32Array(values.length)
  const at = (x: number, y: number) => valueAt(values, y * width + x)
  for (let y = 1; y < height - 1; y += 1)
    for (let x = 1; x < width - 1; x += 1) {
      const [nw, n, ne] = [at(x - 1, y - 1), at(x, y - 1), at(x + 1, y - 1)]
      const [west, east] = [at(x - 1, y), at(x + 1, y)]
      const [sw, south, se] = [at(x - 1, y + 1), at(x, y + 1), at(x + 1, y + 1)]
      gx[y * width + x] = ne + 2 * east + se - nw - 2 * west - sw
      gy[y * width + x] = sw + 2 * south + se - nw - 2 * n - ne
    }
  return { gx, gy }
}

/**
 * Each detail block's gradient structure tensor: its coherence (0 for gradients every way, 1 for
 * all one way), the gradients' angle in degrees from x (0 for vertical streaks, ±90 for
 * horizontal), its RMS gradient, and the share of its pixels with half that or more, which a single
 * edge keeps low and a field of streaks high.
 * @param plane - The frame's luma.
 * @returns The grid's shape and each block's structure.
 */
function structure(plane: Plane): Grid & Structure {
  const { gx, gy } = sobel(plane)
  const xx = blockMeans(plane, detailBlock, (pixel) => valueAt(gx, pixel) ** 2)
  const yy = blockMeans(plane, detailBlock, (pixel) => valueAt(gy, pixel) ** 2)
  const xy = blockMeans(plane, detailBlock, (pixel) => valueAt(gx, pixel) * valueAt(gy, pixel))
  const energy = xx.values.map((value, cell) => Math.sqrt(value + valueAt(yy.values, cell)))
  const cellOf = (pixel: number) =>
    Math.floor(Math.floor(pixel / plane.width) / detailBlock) * xx.columns +
    Math.floor((pixel % plane.width) / detailBlock)
  const fill = blockMeans(plane, detailBlock, (pixel) =>
    Math.hypot(valueAt(gx, pixel), valueAt(gy, pixel)) >= 0.5 * valueAt(energy, cellOf(pixel))
      ? 1
      : 0,
  )
  const coherence = new Float32Array(xx.values.length)
  const angle = new Float32Array(xx.values.length)
  for (let cell = 0; cell < coherence.length; cell += 1) {
    const [a, b, c] = [valueAt(xx.values, cell), valueAt(yy.values, cell), valueAt(xy.values, cell)]
    coherence[cell] = a + b > 0 ? Math.hypot(a - b, 2 * c) / (a + b) : 0
    angle[cell] = (Math.atan2(2 * c, a - b) * 90) / Math.PI
  }
  return { ...xx, coherence, angle, energy, fill: fill.values }
}

const agree = (a: number, b: number, within: number): boolean => {
  const apart = Math.abs(a - b) % 180
  return Math.min(apart, 180 - apart) <= within
}

/**
 * Texture stretch: blocks full of parallel streaks (coherent gradients, most of the block's pixels
 * on one) beside another streaking the same way, as a texture smeared along one axis draws.
 * Streaks within streakLevel degrees of horizontal are ignored: a floor seen at a grazing angle
 * foreshortens its texture into just such streaks.
 * @param plane - The frame's luma, from the detail stream.
 * @param tuning - The thresholds.
 * @returns A finding scored by its agreeing streak blocks, or null.
 */
export function stretch(plane: Plane, tuning: Tuning): Finding | null {
  const grid = structure(plane)
  const streaky = (cell: number) =>
    valueAt(grid.energy, cell) >= tuning.streakEnergy &&
    valueAt(grid.coherence, cell) >= tuning.streakCoherence &&
    valueAt(grid.fill, cell) >= tuning.streakFill &&
    Math.abs(valueAt(grid.angle, cell)) <= 90 - tuning.streakLevel
  const neighbours = (cell: number) => {
    const column = cell % grid.columns
    return [
      column > 0 ? cell - 1 : -1,
      column < grid.columns - 1 ? cell + 1 : -1,
      cell - grid.columns,
      cell + grid.columns,
    ].filter((other) => other >= 0 && other < grid.values.length)
  }
  const cells = flagged(
    grid,
    (_, cell) =>
      streaky(cell) &&
      neighbours(cell).some(
        (other) =>
          streaky(other) &&
          agree(valueAt(grid.angle, cell), valueAt(grid.angle, other), tuning.streakAngle),
      ),
  )
  return cells.length >= tuning.streakBlocks ? finding('stretch', grid, cells, cells.length) : null
}
