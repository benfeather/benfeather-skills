// freshResult runs an operation in a new godot-dev process, as merge does after it changes the toolkit.
import '../../src/registry.ts'
import { afterEach, expect, it } from 'vitest'

import { freshResult } from '../../src/mcp/fresh.ts'
import { fixture } from '../support/fixtures.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})
function setup() {
  const f = fixture()
  cleanup.push(f.close)
  f.write('godot-dev.json', JSON.stringify({ version: 1, devShell: 'none' }))
  return f
}

it("a fresh process's result is the operation's", async () => {
  const f = setup()
  const result = await freshResult(f.ws, 'job list', {}, { signal: new AbortController().signal })
  expect(result).toMatchObject({ ok: true, operation: 'job list', data: [] })
})

it("a fresh process's error is the call's, and one stopped before its result is named", async () => {
  const f = setup()
  const unknown = await freshResult(f.ws, 'no such', {}, { signal: new AbortController().signal })
  expect(unknown.error?.code).toBe('INVALID_ARGUMENT')
  const controller = new AbortController()
  const stopped = freshResult(f.ws, 'job list', {}, { signal: controller.signal })
  controller.abort()
  expect((await stopped).error?.code).toBe('FRESH_PROCESS_FAILED')
})
