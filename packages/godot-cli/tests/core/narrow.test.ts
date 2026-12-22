import { ToolError } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import { present, valueAt } from '../../src/core/narrow.ts'

it('passes a value through, and names what is missing as an internal error', () => {
  expect(present(0, 'a count')).toBe(0)
  expect(() => {
    present(undefined, 'a count')
  }).toThrow(ToolError)
  expect(() => {
    present(null, 'a count')
  }).toThrow(/a count/u)
})

it('reads a list at an index, and names an index past its end', () => {
  expect(valueAt([4, 0], 1)).toBe(0)
  expect(() => valueAt(new Uint8Array(2), 2)).toThrow(/entry 2/u)
})
