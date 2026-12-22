// scene walk's thresholds and its temporal detectors, each a pure function of luma planes: flicker
// between two runs of the same walk, one-frame spikes, and change while the camera is still. The
// detectors of a single frame (holes, black, stretch) are walk-surface.ts's.
import { ToolError } from '@benfeather-skills/engine-runtime'

import { valueAt } from '../core/narrow.ts'

import {
  differenceGrid,
  flagged,
  regionOf,
  type Grid,
  type Plane,
  type Region,
} from './walk-blocks.ts'
import { swayedApart, unmovedChange, type Moment } from './walk-motion.ts'

/** Every detector's thresholds, each overridable with --tune KEY=VALUE. Luma is 0-255. */
export const defaultTuning = {
  /** Run flicker: a block's mean luma difference between the two runs that flags it. */
  runBlock: 6,
  /** Run flicker: flagged blocks that flag the frame. */
  runBlocks: 2,
  /** Run flicker: pixels of the shrunk frame a block may have moved between the runs, as swaying
   * foliage and drifting clouds do, and not flag. */
  runSway: 4,
  /** Blink: a block's change to and from the frame, over the change between its neighbours. */
  blinkRatio: 3,
  /** Blink: and the smaller of its changes to and from the frame at least this. */
  blinkFloor: 8,
  /** Blink: blinking blocks that flag the frame. */
  blinkBlocks: 3,
  /** Blink: blocks that the camera's step sweeps a thing across, over which it is too near the
   * lens to tell from one that blinks. */
  blinkSweep: 2,
  /** Still: a block's change from the frame before, with the camera still, that flags it. */
  stillFloor: 8,
  /** Still: flagged blocks that flag the frame. */
  stillBlocks: 4,
  /** Hole: geometry mask alpha at or under which nothing covers a pixel. */
  holeAlpha: 8,
  /** Hole and black: degrees below the horizon where pixels start counting. */
  holeMargin: 3,
  /** Hole: the share of a block's counted pixels that must be holes to flag it. */
  holeShare: 0.5,
  /** Hole: flagged blocks that flag the frame. */
  holeBlocks: 4,
  /** Black: luma at or under which a covered pixel is black. */
  blackLuma: 6,
  /** Black: the share of a block's counted pixels that must be black to flag it. */
  blackShare: 0.9,
  /** Black: flagged blocks that flag the frame. */
  blackBlocks: 12,
  /** Stretch: the coherence (0-1) of a block's gradients above which they run one way. */
  streakCoherence: 0.8,
  /** Stretch: the share of a block's pixels with a gradient of half its RMS or more. */
  streakFill: 0.55,
  /** Stretch: the RMS Sobel gradient under which a block is flat and never streaks. */
  streakEnergy: 10,
  /** Stretch: degrees off horizontal within which streaks are ignored, as a floor foreshortens. */
  streakLevel: 30,
  /** Stretch: degrees within which neighbouring streak blocks agree. */
  streakAngle: 15,
  /** Stretch: agreeing streak blocks that flag the frame. */
  streakBlocks: 6,
}

/** The detectors' thresholds. */
export type Tuning = { -readonly [key in keyof typeof defaultTuning]: number }

/** What flags a frame. */
export type Kind = 'run-flicker' | 'blink' | 'still' | 'hole' | 'black' | 'stretch'

/** A detector's finding on one frame: its score (in the kind's units) and where in the frame. */
export type Finding = Readonly<{ kind: Kind; score: number; region: Region }>

/** Block side, in pixels of the motion stream, of the flicker, blink, still, hole and black grids. */
export const motionBlock = 8
/** Block side, in pixels of the detail stream, of the stretch grid. */
export const detailBlock = 16

/**
 * A finding of `kind` over the given blocks of a grid.
 * @param kind - What it found.
 * @param grid - The grid the blocks are in.
 * @param cells - The flagged blocks; at least one.
 * @param score - Its score.
 * @returns The finding, its score rounded to 0.01.
 */
export const finding = (
  kind: Kind,
  grid: Grid,
  cells: readonly number[],
  score: number,
): Finding => ({
  kind,
  score: Math.round(score * 100) / 100,
  region: regionOf(grid, cells),
})

/**
 * The largest value of the given blocks.
 * @param grid - The grid.
 * @param cells - The blocks.
 * @returns Their largest value.
 */
const largest = (grid: Grid, cells: readonly number[]): number =>
  Math.max(...cells.map((cell) => valueAt(grid.values, cell)))

/**
 * Flicker between runs: blocks whose luma differs between the same frame of two runs, wherever
 * within runSway pixels the other run may have moved them.
 * @param first - The frame in the first run.
 * @param second - The frame in the second.
 * @param tuning - The thresholds.
 * @returns A finding scored by the largest block difference, or null.
 */
export function runFlicker(first: Plane, second: Plane, tuning: Tuning): Finding | null {
  const grid = differenceGrid(first, second, motionBlock)
  const cells = flagged(
    grid,
    (value, cell) =>
      value >= tuning.runBlock &&
      swayedApart([first, second], motionBlock, cell, tuning.runSway) >= tuning.runBlock,
  )
  return cells.length >= tuning.runBlocks
    ? finding('run-flicker', grid, cells, largest(grid, cells))
    : null
}

/**
 * A blink: blocks where the frame differs from both the frame before and the frame after, while
 * those two agree over the block and every block around it, as a one-frame flash or flicker draws.
 * Camera motion moves the frames around it apart at least as much as it moves each from this one,
 * and a thin feature crossing a block in one frame leaves the blocks beside it disagreeing, so
 * neither blinks. A thing swept further than that in a frame leaves no such trace, so most of a
 * block's change must also remain once the camera's motion is accounted for.
 * @param moment - The frame between its neighbours, and the camera's motion over them.
 * @param tuning - The thresholds.
 * @returns A finding scored by the largest of its blocks' smaller change, or null.
 */
export function blink(moment: Moment, tuning: Tuning): Finding | null {
  const [from, now, to] = moment.planes
  const before = differenceGrid(from, now, motionBlock)
  const after = differenceGrid(now, to, motionBlock)
  const across = differenceGrid(from, to, motionBlock)
  const both = before.values.map((value, cell) => Math.min(value, valueAt(after.values, cell)))
  const grid = { ...before, values: both }
  const cells = flagged(
    grid,
    (value, cell) =>
      value >= tuning.blinkFloor &&
      value >= tuning.blinkRatio * aroundMax(across, cell) &&
      tuning.blinkRatio * unmovedChange(moment, motionBlock, cell) >= value,
  )
  return cells.length >= tuning.blinkBlocks
    ? finding('blink', grid, cells, largest(grid, cells))
    : null
}

/**
 * The largest value of a block and the eight around it.
 * @param grid - The grid.
 * @param cell - The block.
 * @returns The largest value among them.
 */
function aroundMax(grid: Grid, cell: number): number {
  const [column, row] = [cell % grid.columns, Math.floor(cell / grid.columns)]
  let most = 0
  for (let y = Math.max(0, row - 1); y <= Math.min(grid.rows - 1, row + 1); y += 1)
    for (let x = Math.max(0, column - 1); x <= Math.min(grid.columns - 1, column + 1); x += 1)
      most = Math.max(most, valueAt(grid.values, y * grid.columns + x))
  return most
}

/**
 * Change while the camera stands still (a hold): what moves then is the scene, flicker or animation.
 * @param change - The frame's change grid.
 * @param tuning - The thresholds.
 * @returns A finding scored by the largest block change, or null.
 */
export function still(change: Grid, tuning: Tuning): Finding | null {
  const cells = flagged(change, (value) => value >= tuning.stillFloor)
  return cells.length >= tuning.stillBlocks
    ? finding('still', change, cells, largest(change, cells))
    : null
}

/**
 * The thresholds with each KEY=VALUE override applied.
 *
 * @param overrides - KEY=VALUE pairs, each key one of defaultTuning's.
 * @returns The thresholds.
 * @throws ToolError INVALID_ARGUMENT for an unknown key or a value that is not a number.
 */
export function tuningOf(overrides: readonly string[]): Tuning {
  const tuning: Tuning = { ...defaultTuning }
  for (const pair of overrides) {
    const [, key, value] = /^(\w+)=(.+)$/u.exec(pair) ?? []
    const number = Number(value)
    if (!isTuningKey(key) || !Number.isFinite(number))
      throw new ToolError(
        'INVALID_ARGUMENT',
        `--tune ${pair} is not KEY=NUMBER with KEY one of ${Object.keys(defaultTuning).join(', ')}.`,
      )
    tuning[key] = number
  }
  return tuning
}

const isTuningKey = (key: string | undefined): key is keyof Tuning =>
  key !== undefined && Object.hasOwn(defaultTuning, key)
