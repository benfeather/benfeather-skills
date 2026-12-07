import { expect, it } from 'vitest'

import { errorCode } from '../src/error-code.ts'
import { readJson } from '../src/json-file.ts'
import { asToolError, detailsObject, ToolError } from '../src/tool-error.ts'

it('a ToolError keeps its cause, and is retryable only when it says so', () => {
  const cause = new Error('disk')
  const error = new ToolError('IO', 'failed', null, { cause, retryable: true })
  expect(error).toMatchObject({ code: 'IO', cause, retryable: true })
  const plain = new ToolError('IO', 'failed')
  expect(plain.retryable).toBe(false)
  expect(plain.cause).toBeUndefined()
})

it("a failure's details are an object to add to: its own fields, none, or itself under details", () => {
  expect(detailsObject({ a: 1 })).toEqual({ a: 1 })
  expect(detailsObject(null)).toEqual({})
  expect(detailsObject(undefined)).toEqual({})
  expect(detailsObject([1])).toEqual({ details: [1] })
  expect(detailsObject('why')).toEqual({ details: 'why' })
})

it('any failure is a ToolError: itself, CANCELLED once aborted, else INTERNAL_ERROR', () => {
  const own = new ToolError('BUSY', 'busy')
  expect(asToolError(own, true)).toBe(own)
  expect(asToolError(new Error('boom'), false)).toMatchObject({
    code: 'INTERNAL_ERROR',
    message: 'boom',
  })
  expect(asToolError('stopped', true)).toMatchObject({ code: 'CANCELLED', message: 'stopped' })
})

it("a system error's code is read, and anything else has none", () => {
  expect(errorCode(Object.assign(new Error('gone'), { code: 'ENOENT' }))).toBe('ENOENT')
  expect(errorCode(new Error('plain'))).toBeUndefined()
  expect(errorCode('ENOENT')).toBeUndefined()
})

it('JSON that cannot be read fails INVALID_JSON naming its file', () => {
  expect(() => readJson('/nonexistent/x.json')).toThrow(
    /Cannot read JSON at \/nonexistent\/x\.json/u,
  )
})
