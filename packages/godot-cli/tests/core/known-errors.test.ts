// A project's known engine errors (engine.knownErrors): what each verdict on a run makes of them.
import type { ProcessResult } from '@benfeather-skills/engine-runtime'
import { describe, expect, it } from 'vitest'

import { projectConfigSchema } from '../../src/core/config.ts'
import { assertEngine } from '../../src/core/engine-errors.ts'
import { sweepCases } from '../../src/engine/sweep-verdict.ts'
import { analyzeCopy } from '../../src/scenario/verdict.ts'
import { requireStage } from '../../src/scene/stage.ts'
import { staged } from '../support/scene-staged.ts'

const line = "ERROR: Object 'Player' already has member 'play'."
const knownErrors = [{ line, reason: "the add-on's bug #26" }]

/**
 * A Godot run that exited 0 having printed `output`.
 * @param output - What it printed.
 * @returns The run.
 */
const exited = (output: string): ProcessResult => ({
  command: ['godot'],
  exitCode: 0,
  output,
  timedOut: false,
  log: null,
})

/**
 * Whether a check passes rather than throws.
 * @param check - The check.
 * @returns Whether it passes.
 */
const holds = (check: () => void): boolean => {
  try {
    check()
    return true
  } catch {
    return false
  }
}

/** Each operation's verdict on a run that otherwise passed: whether its output passes too. */
const verdicts: Readonly<Record<string, (output: string) => boolean>> = {
  'a test runner': (output) =>
    holds(() => {
      assertEngine(exited(output), 'tests', knownErrors)
    }),
  'a scene command': (output) =>
    holds(() => {
      requireStage(staged({ ok: true }, { output }, false, knownErrors), 'SCENE_FAILED', 'shot')
    }),
  'a scenario copy': (output) =>
    analyzeCopy(exited(`${output}Scenario: 1 checks, 0 failures\n`), { knownErrors, network: {} })
      .ok,
  'a seed sweep': (output) =>
    sweepCases([{ start: 0, n: 1, result: exited(`${output}Seed 0: ok\n`) }], {
      replay: String,
      knownErrors,
    }).every((seed) => seed.ok),
}

describe.each(Object.entries(verdicts))('%s', (_, passes) => {
  it('passes a run that logs a known error, and fails any other line', () => {
    expect(passes(`${line}\n   at: bind (core/object.cpp:1)\n`)).toBe(true)
    expect(passes(`${line}\nERROR: another\n`)).toBe(false)
    expect(passes(`${line} And more.\n`)).toBe(false)
  })
})

it('refuses a known error with no reason, or one that names no whole ERROR: line', () => {
  const accepts = (error: object) =>
    projectConfigSchema.safeParse({ engine: { knownErrors: [error] } }).success
  expect(accepts({ line, reason: 'bug #26' })).toBe(true)
  expect(accepts({ line })).toBe(false)
  expect(accepts({ line, reason: ' ' })).toBe(false)
  expect(accepts({ line: 'ERROR: ', reason: 'all of them' })).toBe(false)
  expect(accepts({ line: 'SCRIPT ERROR: Invalid call.', reason: 'ours to fix' })).toBe(false)
})
