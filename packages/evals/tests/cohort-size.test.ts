import { describe, expect, it } from 'vitest'

import { predictCohort, runsToFind } from '../src/cohort-size.ts'

/** The variance of four cohorts of `correction`, skills runs then none runs, as the probe for #235 split it. */
const MEASURED = { conditions: [0.043125, 0.0049306], rest: 0.0228472 } as const

describe('predictCohort', () => {
  // The two-condition probe's own table for those cohorts, to the digits it printed.
  it.each([
    [6, 0.093, 0.52],
    [8, 0.08, 0.45],
    [12, 0.065, 0.36],
    [16, 0.056, 0.31],
    [24, 0.045, 0.25],
    [36, 0.037, 0.21],
  ])('agrees with the measured cohorts at %i runs per condition', (runs, error, margin) => {
    const predicted = predictCohort(MEASURED, runs)
    expect(predicted.runs).toBe(runs)
    expect(predicted.standardError).toBeCloseTo(error, 3)
    expect(predicted.margin).toBeCloseTo(margin, 2)
  })
})

describe('runsToFind', () => {
  // (0.02 + 0.02) / 4 + 0.24 / 16 = 0.025, whose root is 0.158; times 5.6, 0.885.
  it('is the size whose margin is the one asked for', () => {
    const variance = { conditions: [0.02, 0.02], rest: 0.24 } as const
    expect(predictCohort(variance, 4).margin).toBeCloseTo(5.6 * Math.sqrt(0.025), 12)
    expect(runsToFind(5.6 * Math.sqrt(0.025), variance)).toBe(4)
  })

  it.each([0.1, 0.3, 0.55, 1])('is the smallest that finds a margin of %d', (margin) => {
    const runs = runsToFind(margin, MEASURED)
    expect(predictCohort(MEASURED, runs).margin).toBeLessThanOrEqual(margin)
    expect(predictCohort(MEASURED, runs - 1).margin).toBeGreaterThan(margin)
  })

  it('is one run when nothing varies', () => {
    expect(runsToFind(0.3, { conditions: [0, 0], rest: 0 })).toBe(1)
  })
})
