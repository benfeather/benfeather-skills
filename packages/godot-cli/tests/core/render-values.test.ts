// Plain text for each shape of value a result's data can hold, and a result with little to say.
import type { Result } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import { renderError, renderResult, renderSteps, renderValue } from '../../src/core/render.ts'

/**
 * A passed result of `operation`, holding `data`.
 *
 * @param operation - The operation's name, if any.
 * @param data - Its data.
 * @returns The result.
 */
const passed = (operation: string | null, data: unknown): Result => ({
  version: 1,
  ok: true,
  operation,
  jobId: null,
  data,
  error: null,
})

it('renders nothing for no value, a string as itself and any other scalar as its text', () => {
  expect(renderValue(null)).toBe('')
  expect(renderValue('done\n')).toBe('done')
  expect(renderValue(3)).toBe('3')
  expect(renderValue(10n)).toBe('10')
})

it("an error's message that is no text renders as its JSON", () => {
  expect(renderError({ code: 'BAD', message: { why: 'shape' } })).toBe('BAD: {"why":"shape"}')
})

it('leaves out empty fields, and lists a long run of scalars one to a line', () => {
  const words = Array.from({ length: 30 }, (_, index) => `word-${index}`)
  const text = renderValue({ none: undefined, blank: '', empty: {}, nothing: [], words })
  expect(text.split('\n')).toEqual(['words:', ...words.map((word) => `  - ${word}`)])
})

it('an empty record in a list is a bare dash', () => {
  expect(renderValue([{}, { a: 1 }])).toBe('- \n- a: 1')
})

it('a passed step gives its time and the files it changed; a failed one, its error', () => {
  const text = renderSteps([
    { step: 'format', ok: true, seconds: 2, data: { changed: ['a.gd', 'b.gd'] } },
    { step: 'names', ok: true },
    { step: 'lint', ok: false, error: { code: 'LINT_FAILED', message: 'Two problems.' } },
  ])
  expect(text).toBe(
    'ok    format  2 s  changed a.gd, b.gd\nok    names\nFAIL  lint  LINT_FAILED: Two problems.',
  )
})

it('a passed result with nothing to show says the operation passed', () => {
  expect(renderResult(passed('format', null), '/repo')).toBe('format: ok')
  expect(renderResult(passed(null, null), '/repo')).toBe('operation: ok')
  expect(renderResult(passed('', { files: 2 }), '/repo')).toBe('files: 2')
})
