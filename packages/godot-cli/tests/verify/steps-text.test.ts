import { expect, it } from 'vitest'

import { stepsText } from '../../src/verify/step-cases.ts'

it('a pass with no steps nor verdict to show has no text, and steps alone show as steps', () => {
  expect(stepsText({})).toBe('')
  expect(stepsText({ steps: [{ step: 'format', ok: true, seconds: 1 }] })).toBe('ok    format  1 s')
})
