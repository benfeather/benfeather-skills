// What the bench tells its reader: the verdict first, a number the machine can't give named as
// such, and each hitch with the part of the frame that was slow.
import { expect, it } from 'vitest'

import { benchFile } from '../../src/bench/bench-file.ts'
import { reportOf, reportSchema } from '../../src/bench/report.ts'
import { describeReport } from '../../src/bench/report-text.ts'
import { played, rawFrames } from './played.ts'

const file = (targets: Readonly<Record<string, number>> = {}) =>
  benchFile.parse({
    scene: 'res://main.tscn',
    segments: [{ name: 'hall', keys: [{ at: [0, 0, 0], hold: 1 }] }],
    targets,
  })

const about = { size: [1920, 1080], clips: ['hall'] }

it('a number the machine cannot give reads as not measured, in the text and the file', () => {
  const report = reportOf({ ...about, file: file({ gpu_ms: 5 }) }, [played([rawFrames([5000])])])
  const text = describeReport(report)
  expect(text.segments[0]).toContain('GPU not measured')
  expect(text.result).toBe('undecided: 0 of 1 targets met')
  expect(text.targets).toEqual(['hall gpu_ms <= 5: no verdict (not measured)'])
  expect(reportSchema.parse(JSON.parse(JSON.stringify(report))).segments[0]?.numbers.gpu_ms).toBe(
    null,
  )
})

it("a median carries its runs' spread, and one that never moved carries none", () => {
  const runs = [5000, 6000, 9000].map((frame) => played([rawFrames([frame])]))
  const [line] = describeReport(reportOf({ ...about, file: file() }, runs)).segments
  expect(line).toContain('mean 6 (5-9)')
  expect(line).toContain('draw 2 ')
})

it('a hitch names its run, its time and its slow part, the worst first', () => {
  const slow = rawFrames([10_000, 60_000, 40_000], { physics: [0, 0, 38_000] })
  const report = reportOf({ ...about, file: file() }, [played([rawFrames([5000])]), played([slow])])
  expect(describeReport(report).hitches).toEqual([
    'hall at 0.01 s of run 2: 60 ms, of which draw 50',
    'hall at 0.07 s of run 2: 40 ms, of which physics 38',
  ])
})

it('what was logged is told once, with how often and where', () => {
  const log = [
    { line: 'WARNING: late', count: 1 },
    { line: 'ERROR: lost', count: 2 },
  ]
  const run = played([rawFrames([5000], { log })], [{ line: 'WARNING: slow', count: 1 }])
  const text = describeReport(reportOf({ ...about, file: file() }, [run, run]))
  expect(text.logged).toEqual([
    'hall: ERROR: lost (4 times in 2 runs)',
    'hall: WARNING: late (2 times in 2 runs)',
    'outside the segments: WARNING: slow (2 times in 2 runs)',
  ])
})
