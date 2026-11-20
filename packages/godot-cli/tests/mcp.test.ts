import '../src/operations/index.ts'
import { expect, it } from 'vitest'

import { godotCall, type Call } from '../src/operations/mcp.ts'
import { useFixtures } from './fixtures.ts'

const setup = useFixtures()

// No job: a call that passes the catalog check stops at the bridge's job, not at the editor.
function callWithoutBridge(calls: readonly Call[]): Promise<unknown> {
  return godotCall(
    { ws: setup().ws, env: process.env, signal: new AbortController().signal },
    calls,
  )
}

it('a wrong argument key names the tool and the keys it takes, before the bridge starts', async () => {
  await expect(
    callWithoutBridge([
      { name: 'resource_write', arguments: { path: 'res://a.tres', properties: {} } },
    ]),
  ).rejects.toMatchObject({
    code: 'INVALID_ARGUMENT',
    message: expect.stringMatching(
      /resource_write .*path.*takes .*file_path.*\(see mcp catalog resource_write\)/u,
    ),
  })
})

it('a missing required argument is named', async () => {
  await expect(
    callWithoutBridge([{ name: 'resource_write', arguments: { properties: {} } }]),
  ).rejects.toMatchObject({
    code: 'INVALID_ARGUMENT',
    message: expect.stringMatching(/resource_write .*file_path/u),
  })
})

it('an unknown tool is named', async () => {
  await expect(callWithoutBridge([{ name: 'editor_refesh', arguments: {} }])).rejects.toMatchObject(
    { code: 'INVALID_ARGUMENT', message: expect.stringMatching(/editor_refesh.*mcp catalog/u) },
  )
})

it('a call the catalog accepts goes on to the bridge', async () => {
  await expect(
    callWithoutBridge([{ name: 'editor_refresh', arguments: {} }]),
  ).rejects.not.toMatchObject({ code: 'INVALID_ARGUMENT' })
})
