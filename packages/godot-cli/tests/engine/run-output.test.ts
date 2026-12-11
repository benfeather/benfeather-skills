import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { engineRunLog, runLines, runLinesText } from '../../src/engine/run-output.ts'
import { probeLines, probeLog } from '../support/probe-log.ts'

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

it("reads back a flooded log's first errors and exit leaks, not all of it", () => {
  const dir = mkdtempSync(join(tmpdir(), 'engine-run-log-'))
  try {
    const log = join(dir, 'engine.log')
    const flood = `${'x'.repeat(1023)}\n`.repeat(16 * 1024)
    const first = 'SCRIPT ERROR: Compile Error: Identifier not found: port'
    const leak = 'WARNING: ObjectDB instances leaked at exit (run with --verbose for details).'
    writeFileSync(log, `${first}\n${flood}${leak}\n`)
    const result = { command: ['godot'], exitCode: 1, output: '', timedOut: true, log }
    const text = engineRunLog(result)
    expect(text.split('\n')[0]).toBe(first)
    expect(text).toContain(leak)
    expect(text.length).toBeLessThan(flood.length)
    expect(text).toMatch(/left out/u)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

it('reads back a small log whole', () => {
  const dir = mkdtempSync(join(tmpdir(), 'engine-run-log-'))
  try {
    const log = join(dir, 'engine.log')
    writeFileSync(log, probeLog)
    const result = { command: ['godot'], exitCode: 0, output: '', timedOut: false, log }
    expect(engineRunLog(result)).toBe(probeLog)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

it('a run with nothing of its own says so, and one without a log reads its output', () => {
  expect(runLinesText(runLines('Godot Engine v4.7.2.stable.official\n'))).toBe(
    'No output of its own.',
  )
  const result = {
    command: ['godot'],
    exitCode: 0,
    output: 'printed\n',
    timedOut: false,
    log: null,
  }
  expect(engineRunLog(result)).toBe('printed\n')
})
