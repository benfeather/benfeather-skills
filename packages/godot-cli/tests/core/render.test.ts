import { type Result, ToolError, requireSuccess } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'

import { execute } from '../../src/core/operations.ts'
import {
  renderError,
  renderResult,
  renderSteps,
  renderValue,
  stepNotes,
} from '../../src/core/render.ts'
import { loadOperations } from '../../src/registry.ts'
import { verdictData, verdictOf } from '../../src/verdict/verdict.ts'
import { requireSteps, type StepResult } from '../../src/verify/step-cases.ts'
import { fixture } from '../support/fixtures.ts'
import { instance } from '../support/shapes.ts'

await loadOperations()

const fixtures: ReturnType<typeof fixture>[] = []
afterEach(() => {
  for (const f of fixtures.splice(0)) f.close()
})

/**
 * A failed verify's result over `steps`, as requireSteps refuses them, in job-1.
 * @param steps - The steps.
 * @returns A failed verify's result over `steps`, as requireSteps refuses them, in job-1.
 */
function failure(steps: readonly Readonly<StepResult>[]): Result {
  try {
    requireSteps(steps, 'VERIFY_FAILED')
  } catch (thrown) {
    const { code, message, details } = instance(ToolError, thrown)
    const error = { code, message, details, retryable: false }
    return { version: 1, ok: false, operation: 'verify', jobId: 'job-1', data: null, error }
  }
  throw new Error('the gate passed')
}

it('plain text keeps nesting, multi-line strings and short lists readable', () => {
  expect(
    renderValue({ path: 'a.md', args: ['--seed', '1'], nested: { ok: true, text: 'one\ntwo' } }),
  ).toBe('path: a.md\nargs: --seed 1\nnested:\n  ok: true\n  text:\n    one\n    two')
})

it('a failed gate shows its tally, each failed step with its output and log, relative to the checkout', () => {
  const text = renderResult(
    failure([
      { step: 'format', ok: true, seconds: 0.5 },
      {
        step: 'lint',
        ok: false,
        seconds: 1,
        error: {
          code: 'PROCESS_FAILED',
          message: 'gdlint exited 1',
          details: { output: 'a.gd:2: Error: bad name\n', log: '/repo/.tmp/lint.log' },
        },
      },
    ]),
    '/repo',
  )
  expect(text).toContain('1 of 2 steps passed; FAIL lint; ok format')
  expect(text).toContain('FAIL lint: PROCESS_FAILED: gdlint exited 1')
  expect(text).toContain('a.gd:2: Error: bad name')
  expect(text).toContain('log: .tmp/lint.log')
  expect(text).not.toContain('/repo/')
  expect(text.endsWith('job: job-1 failed: VERIFY_FAILED')).toBe(true)
})

it('a failed command over thousands of files renders with one cut, not two', () => {
  const files = Array.from({ length: 2000 }, (_, i) => `docs/page_${i}.md`)
  let error: unknown
  try {
    requireSuccess({
      command: ['oxfmt', '--check', ...files],
      exitCode: 1,
      output: 'docs/page_7.md\n',
      timedOut: false,
      log: null,
    })
  } catch (caught) {
    error = caught
  }
  const failed = instance(ToolError, error)
  const text = renderError({ code: failed.code, message: failed.message, details: failed.details })
  expect(text).toContain(
    'command: oxfmt --check docs/page_0.md docs/page_1.md … 1994 more arguments docs/page_1996.md docs/page_1997.md docs/page_1998.md docs/page_1999.md',
  )
  expect(text.match(/…/gu)).toHaveLength(1)
})

it('a list of records nests under dashes, and a long list stops at 200 items', () => {
  expect(renderValue({ runs: [{ name: 'smoke', ok: true }, 'note'] })).toBe(
    'runs:\n  - name: smoke\n    ok: true\n  - note',
  )
  const text = renderValue(Array.from({ length: 205 }, (_, i) => ({ i })))
  expect(text.split('\n')).toHaveLength(201)
  expect(text.endsWith('… 5 more')).toBe(true)
})

it('long output keeps its end, where verdicts are printed', () => {
  const text = renderValue({ output: `${'x\n'.repeat(5000)}VERDICT\n` })
  expect(text).toContain('earlier characters elided')
  expect(text.trimEnd().endsWith('VERDICT')).toBe(true)
})

it('outline lists a script declarations but not its comments, and rejects unknown kinds', async () => {
  const f = fixture({
    'a.gd':
      'class_name A\nextends Node\n# not a heading\n@export var speed := 1.0\nvar x := 0\nfunc f() -> void:\n\tpass\n',
    'notes.txt': 'plain\n',
  })
  fixtures.push(f)
  const result = await execute('outline', { files: ['a.gd'] }, f.ws.root)
  expect(renderResult(result, f.ws.root)).toBe(
    '== a.gd (8 lines)\n1:class_name A\n2:extends Node\n4:@export var speed := 1.0\n5:var x := 0\n6:func f() -> void:',
  )
  const unknown = await execute('outline', { files: ['notes.txt'] }, f.ws.root)
  expect(unknown.error?.code).toBe('UNSUPPORTED_FILE')
})

it("a step's note follows its time, and the notes alone are what the hook adds to PASS", () => {
  const steps = [
    { step: 'format', ok: true, seconds: 0.5 },
    { step: 'tests', ok: true, seconds: 12, data: { passed: 3, note: 'ran 3 of 99 tests: why' } },
  ]
  expect(renderSteps(steps)).toBe('ok    format  0.5 s\nok    tests  12 s  ran 3 of 99 tests: why')
  expect(stepNotes(steps)).toBe('tests: ran 3 of 99 tests: why')
})

it('a step that ran nothing, standing on its reason, says so after its time', () => {
  const run = { noun: 'level', cases: [], nothingToRun: 'the change reaches no level' }
  const steps = [{ step: 'levels', ok: true, seconds: 2, data: verdictData(verdictOf(run), []) }]
  expect(renderSteps(steps)).toBe('ok    levels  2 s  nothing ran: the change reaches no level')
  expect(stepNotes(steps)).toBe('levels: nothing ran: the change reaches no level')
})
