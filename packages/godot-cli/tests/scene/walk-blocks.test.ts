// The block grid's means: every block holds its own pixels alone, the edge ones what is left.
import { expect, it } from 'vitest'

import { blockMeans, cellMean, differenceGrid } from '../../src/scene/walk-blocks.ts'

const size = { width: 7, height: 5 }
const values = Float32Array.from({ length: 35 }, (_, pixel) => (pixel * 37) % 101)
const at = (pixel: number) => values[pixel] ?? 0

it("a grid's every block is the mean of its own pixels, the edge ones of what is left", () => {
  const grid = blockMeans(size, 3, at)
  expect([grid.columns, grid.rows]).toEqual([3, 2])
  const means = Array.from(grid.values, (_, cell) =>
    Math.fround(cellMean(size, 3, cell, (x, y) => at(y * size.width + x))),
  )
  expect([...grid.values]).toEqual(means)
})

it('only counted pixels are in a mean, and a block with none has none', () => {
  const grid = blockMeans(size, 3, at, (pixel) => pixel === 1 || pixel === 8)
  expect(grid.values[0]).toBeCloseTo((at(1) + at(8)) / 2, 4)
  expect(grid.values.slice(1).every((mean) => Number.isNaN(mean))).toBe(true)
})

it('a plane differs from itself nowhere', () => {
  const plane = { ...size, values }
  expect([...differenceGrid(plane, plane, 3).values]).toEqual([0, 0, 0, 0, 0, 0])
})
