import { ToolError } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import { present } from '../../src/core/narrow.ts'

it('passes a value through, and names what is missing as an internal error', () => {
  expect(present(0, 'a count')).toBe(0)
  expect(() => {
    present(undefined, 'a count')
  }).toThrow(ToolError)
  expect(() => {
    present(null, 'a count')
  }).toThrow(/a count/u)
})
