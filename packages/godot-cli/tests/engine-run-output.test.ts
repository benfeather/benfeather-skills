import { expect, it } from 'vitest'

import { runLines, runLinesText } from '../src/operations/engine-run-output.ts'
import { probeLines, probeLog } from './probe-log.ts'

it("keeps a run's own lines, in order, and none of the engine's boilerplate", () => {
  expect(runLines(probeLog)).toEqual({ lines: probeLines, linesCut: 0 })
})

it('greps the lines a pattern matches, in order', () => {
  const grip = probeLines.filter((line) => line.startsWith('[FK-grip]'))
  expect(runLines(probeLog, /^\[FK-grip\]/u).lines).toEqual(grip)
})

it('caps the lines it keeps, counting the rest and keeping the first', () => {
  const log = Array.from({ length: 500 }, (_, i) => `[FK-grip] ${i}`).join('\n')
  const shown = runLines(log, /FK-grip/u)
  expect(shown.lines.length).toBeLessThan(500)
  expect(shown.lines.length + shown.linesCut).toBe(500)
  expect(shown.lines[0]).toBe('[FK-grip] 0')
  expect(runLinesText(shown)).toContain(`${shown.linesCut} more`)
})

it('says when a grep matched nothing, naming its pattern', () => {
  expect(runLinesText(runLines(probeLog, /absent/u), 'absent')).toContain('/absent/')
})
