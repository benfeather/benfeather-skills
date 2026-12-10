import { expect, it } from 'vitest'

import { errorMessage } from '../../src/core/error-message.ts'

it("reads an error's message, and anything else thrown as text", () => {
  expect(errorMessage(new TypeError('bad input'))).toBe('bad input')
  expect(errorMessage('gone')).toBe('gone')
})
