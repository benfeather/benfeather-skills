import { ToolError, ownEnv } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import { operations } from '../../src/core/operations.ts'
import type { Call } from '../../src/mcp/mcp.ts'
import { loadOperations } from '../../src/registry.ts'
import { defined, useFixtures } from '../support/fixtures.ts'

await loadOperations()

const setup = useFixtures()

// What mcp call refused the calls with, as a ToolError's code and message.
async function refusal(calls: readonly Call[]): Promise<{ code: string; message: string }> {
  const error = await callWithoutBridge(calls).then(
    () => new Error('mcp call resolved'),
    (caught: unknown) => caught,
  )
  if (!(error instanceof ToolError)) throw error
  return { code: error.code, message: error.message }
}

// No job: a call that passes the catalog check stops at the bridge's job, not at the editor.
function callWithoutBridge(calls: readonly Call[]): Promise<unknown> {
  return defined(operations.get('mcp call')).handler(
    { ws: setup().ws, env: ownEnv(), signal: new AbortController().signal },
    { calls },
  )
}

it('a wrong argument key names the tool and the keys it takes, before the bridge starts', async () => {
  const { code, message } = await refusal([
    { name: 'resource_write', arguments: { path: 'res://a.tres', properties: {} } },
  ])
  expect(code).toBe('INVALID_ARGUMENT')
  expect(message).toMatch(
    /resource_write .*path.*takes .*file_path.*\(see mcp catalog resource_write\)/u,
  )
})

it('a missing required argument is named', async () => {
  const { code, message } = await refusal([
    { name: 'resource_write', arguments: { properties: {} } },
  ])
  expect(code).toBe('INVALID_ARGUMENT')
  expect(message).toMatch(/resource_write .*needs file_path/u)
})

it('an unknown tool is named', async () => {
  const { code, message } = await refusal([{ name: 'editor_refesh', arguments: {} }])
  expect(code).toBe('INVALID_ARGUMENT')
  expect(message).toMatch(/editor_refesh.*mcp catalog/u)
})

it("a call the catalog accepts, or one to godot-cli's extension, goes on to the bridge", async () => {
  for (const name of ['editor_refresh', 'godot_cli_editor_clear_property']) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- one at a time: each ends before the next is looked at
    const { code } = await refusal([{ name, arguments: {} }])
    expect(code).not.toBe('INVALID_ARGUMENT')
  }
})
