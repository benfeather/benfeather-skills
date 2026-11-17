import { afterEach, expect, test } from 'vitest'

import '../src/operations/index.ts'
import type { ToolError } from '../src/core/context.ts'
import { execute, type Result } from '../src/core/operations.ts'
import { requireSuccess } from '../src/core/process.ts'
import {
  renderError,
  renderResult,
  renderSteps,
  renderValue,
  stepNotes,
} from '../src/core/render.ts'
import { fixture } from './fixtures.ts'

const fixtures: ReturnType<typeof fixture>[] = []
afterEach(() => {
  for (const f of fixtures.splice(0)) f.close()
})

const failure = (details: unknown): Result => ({
  version: 1,
  ok: false,
  operation: 'verify',
  jobId: 'job-1',
  data: null,
  error: { code: 'VERIFY_FAILED', message: 'Failed: lint', details, retryable: false },
})

test('plain text keeps nesting, multi-line strings and short lists readable', () => {
  expect(
    renderValue({ path: 'a.md', args: ['--seed', '1'], nested: { ok: true, text: 'one\ntwo' } }),
  ).toBe('path: a.md\nargs: --seed 1\nnested:\n  ok: true\n  text:\n    one\n    two')
})

test('a failed gate shows each step, the failing output and its log, relative to the checkout', () => {
  const text = renderResult(
    failure([
      { step: 'format', ok: true, seconds: 0.5 },
      {
        step: 'lint',
        ok: false,
        error: {
          code: 'PROCESS_FAILED',
          message: 'gdlint exited 1',
          details: { output: 'a.gd:2: Error: bad name\n', log: '/repo/.tmp/lint.log' },
        },
      },
    ]),
    '/repo',
  )
  expect(text).toContain('ok    format  0.5 s')
  expect(text).toContain('FAIL  lint  PROCESS_FAILED: gdlint exited 1')
  expect(text).toContain('a.gd:2: Error: bad name')
  expect(text).toContain('log: .tmp/lint.log')
  expect(text).not.toContain('/repo/')
  expect(text.endsWith('job: job-1 failed: VERIFY_FAILED')).toBe(true)
})

test('a failed command over thousands of files renders with one cut, not two', () => {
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
  const failed = error as ToolError
  const text = renderError({ code: failed.code, message: failed.message, details: failed.details })
  expect(text).toContain(
    'command: oxfmt --check docs/page_0.md docs/page_1.md … 1994 more arguments docs/page_1996.md docs/page_1997.md docs/page_1998.md docs/page_1999.md',
  )
  expect(text.match(/…/gu)).toHaveLength(1)
})

test('a list of records nests under dashes, and a long list stops at 200 items', () => {
  expect(renderValue({ runs: [{ name: 'smoke', ok: true }, 'note'] })).toBe(
    'runs:\n  - name: smoke\n    ok: true\n  - note',
  )
  const text = renderValue(Array.from({ length: 205 }, (_, i) => ({ i })))
  expect(text.split('\n')).toHaveLength(201)
  expect(text.endsWith('… 5 more')).toBe(true)
})

test('long output keeps its end, where verdicts are printed', () => {
  const text = renderValue({ output: `${'x\n'.repeat(5000)}VERDICT\n` })
  expect(text).toContain('earlier characters elided')
  expect(text.trimEnd().endsWith('VERDICT')).toBe(true)
})

test('outline lists a script declarations but not its comments, and rejects unknown kinds', async () => {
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

test("a step's note follows its time, and the notes alone are what the hook adds to PASS", () => {
  const steps = [
    { step: 'format', ok: true, seconds: 0.5 },
    { step: 'tests', ok: true, seconds: 12, data: { passed: 3, note: 'ran 3 of 99 tests: why' } },
  ]
  expect(renderSteps(steps)).toBe('ok    format  0.5 s\nok    tests  12 s  ran 3 of 99 tests: why')
  expect(stepNotes(steps)).toBe('tests: ran 3 of 99 tests: why')
})
