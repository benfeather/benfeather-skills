// The placement audit's audit file, its report and compare, away from the engine.
import { expect, it } from 'vitest'

import { auditFile } from '../../src/placement/audit-file.ts'
import { compareReports } from '../../src/placement/compare.ts'
import { findingLines, reportOf, type Report } from '../../src/placement/report.ts'

const run = { scene: 'res://yard.tscn', seed: 1 }
type Found = Parameters<typeof reportOf>[2]['findings'][number]

const floats = (
  path: string,
  x: number,
  more: Partial<Extract<Found, { kind: 'floating' }>> = {},
) =>
  ({
    kind: 'floating',
    path,
    mount: 'none',
    at: [x, 1, 0],
    gap: 0.5,
    other: 'Floor',
    ...more,
  }) as const
const clips = (path: string, other: string, x: number) =>
  ({ kind: 'clipping', path, mount: 'none', at: [x, 1, 0], depth: 0.2, other }) as const

const reported = (
  findings: readonly Found[],
  given: Readonly<Record<string, unknown>> = {},
): Report =>
  reportOf(auditFile.parse({ scene: 'yard.tscn', ...given }), run, {
    pieces: 9,
    findings: [...findings],
  })

it('an area holds what is under its node or in its box, whichever corner comes first', () => {
  const report = reported(
    [floats('Shop/Crate', 90), floats('Shopfront', 90), floats('Crate', -3), clips('A', 'B', 2)],
    {
      areas: [
        { name: 'shop', node: 'Shop' },
        {
          name: 'yard',
          box: [
            [5, 5, 5],
            [-5, -5, -5],
          ],
        },
      ],
    },
  )
  expect(report.findings.map((each) => each.area)).toEqual(['shop', 'elsewhere', 'yard', 'yard'])
  expect(report.areas['yard']).toEqual({ floating: 1, clipping: 1 })
  expect(report.counts).toEqual({ floating: 3, clipping: 1 })
})

it("a finding carries the game's teleport line, at its rounded place", () => {
  const [found] = reported([floats('Crate', -0.000001)], { goto: 'tp {x},{y},{z}' }).findings
  expect(found?.goto).toBe('tp 0,1,0')
})

it('an area with neither node nor box, or both, or a shared name, is refused', () => {
  const box = [
    [0, 0, 0],
    [1, 1, 1],
  ]
  for (const areas of [
    [{ name: 'a' }],
    [{ name: 'a', node: 'A', box }],
    [
      { name: 'a', node: 'A' },
      { name: 'a', box },
    ],
  ])
    expect(auditFile.safeParse({ scene: 'yard.tscn', areas }).success).toBe(false)
})

it('a long list of findings ends in how many more the report holds', () => {
  const many = Array.from({ length: 30 }, (_, index) => floats(`Crate${index}`, index))
  const lines = findingLines(reported(many).findings)
  expect(lines.length).toBeLessThan(many.length)
  expect(lines.at(-1)).toMatch(/^\.\.\. \d+ more$/u)
  expect(findingLines(reported([floats('Kite', 0, { gap: null, other: null })]).findings)).toEqual([
    expect.stringContaining('over nothing'),
  ])
})

it('compare lists the findings a change made and those it fixed, and the counts of each area', () => {
  const areas = [{ name: 'shop', node: 'Shop' }]
  const before = reported([floats('Kept', 0), floats('Fixed', 5), floats('Shop/Moved', 10)], {
    areas,
  })
  const after = reported([floats('Kept', 0), floats('Shop/Moved', 12), clips('New', 'Kept', 5)], {
    areas,
  })
  const found = compareReports(before, after)
  expect(found.new).toEqual([expect.stringContaining('New and Kept')])
  expect(found.fixed).toEqual([expect.stringContaining('Fixed')])
  expect(found.areas[0]).toBe('shop: 1 floating, 0 clipping -> 1 floating, 0 clipping')
})

it('compare knows an unnamed piece by its place, as another may take its number', () => {
  const before = reported([floats('Crate:child 4', 0), floats('Crate:child 5', 5)])
  const after = reported([floats('Crate:child 4', 5), floats('Crate:child 5', 20)])
  const found = compareReports(before, after)
  expect(found.new).toEqual([expect.stringContaining('at 20,')])
  expect(found.fixed).toEqual([expect.stringContaining('at 0,')])
})

it('compare counts an area only one report has as empty in the other', () => {
  const before = reported([floats('Shop/A', 0)], { areas: [{ name: 'shop', node: 'Shop' }] })
  const after = reported([floats('Shop/A', 0)], { areas: [{ name: 'market', node: 'Shop' }] })
  expect(compareReports(before, after).areas).toEqual([
    'shop: 1 floating, 0 clipping -> 0 floating, 0 clipping',
    'elsewhere: 0 floating, 0 clipping -> 0 floating, 0 clipping',
    'market: 0 floating, 0 clipping -> 1 floating, 0 clipping',
  ])
})

it('compare refuses reports that audited different things', () => {
  const report = reported([])
  expect(() => compareReports(report, { ...report, seed: 2 })).toThrow('differ in seed')
})
