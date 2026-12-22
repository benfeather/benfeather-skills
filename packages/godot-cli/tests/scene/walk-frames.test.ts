// Which frames scene walk keeps, and how it splits its flags' tiles into sheets.
import { describe, expect, it } from 'vitest'

import { flagImages, keptFrames } from '../../src/scene/walk-frames.ts'
import { pageGroups } from '../../src/scene/walk-outputs.ts'

describe('scene walk kept frames', () => {
  const flag = (kind: 'blink' | 'run-flicker' | 'hole', first: number, peak: number) => ({
    kind,
    first,
    last: peak + 2,
    peak,
  })

  it('keeps the sampled frames and those each flag names, and no others', () => {
    expect(keptFrames([0, 40], [])).toEqual([0, 40])
    expect(keptFrames([0, 40], [flag('hole', 10, 20)])).toEqual([0, 10, 20, 22, 40])
    // A blink is judged against the frame before its peak.
    expect(keptFrames([], [flag('blink', 30, 30)])).toEqual([29, 30, 32])
  })

  it("shows a run-flicker with the repeat's frame and the difference, all of its peak", () => {
    const images = flagImages('frames', flag('run-flicker', 5, 7))
    expect(images.map((image) => image.frame)).toEqual([7, 7, 7])
    expect(new Set(images.map((image) => image.path)).size).toBe(3)
  })
})

describe('scene walk sheet pages', () => {
  it('puts every group on a page, in order, none split across two', () => {
    const groups = Array.from({ length: 40 }, (_, index) =>
      Array.from({ length: (index % 3) + 1 }, () => index),
    )
    const pages = pageGroups(groups, 16)
    expect(pages.flat()).toEqual(groups.map((_, index) => index))
    for (const page of pages)
      expect(page.flatMap((index) => groups[index]).length).toBeLessThanOrEqual(16)
    expect(pageGroups([], 16)).toEqual([])
  })
})
