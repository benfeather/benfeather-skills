// Every refusal an editor route gives before it reaches the editor names its fix: an agent reading
// one alone knows what to run instead.
import { ToolError, ownEnv } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import { operations } from '../../src/core/operations.ts'
import type { Call } from '../../src/mcp/mcp.ts'
import { loadOperations } from '../../src/registry.ts'
import { defined, useFixtures } from '../support/fixtures.ts'
import { namesFix } from '../support/refusals.ts'

await loadOperations()

const make = useFixtures()

/**
 * The message `operation` refuses `input` with in a checkout of `files`, which has no editor.
 * @param operation - The operation.
 * @param input - The input.
 * @param files - The files.
 * @returns The message `operation` refuses `input` with in a checkout of `files`, which has no
 *   editor.
 */
async function refused(
  operation: string,
  input: Readonly<Record<string, unknown>>,
  files: Readonly<Record<string, string>>,
): Promise<string> {
  const { ws } = make(files)
  const ctx = { ws, env: ownEnv(), signal: new AbortController().signal }
  try {
    await defined(operations.get(operation)).handler(ctx, input)
  } catch (error) {
    if (error instanceof ToolError) return error.message
    throw error
  }
  throw new Error(`${operation} refused nothing`)
}

const write: Call = {
  name: 'resource_write',
  arguments: { file_path: 'res://tuning.tres', properties: { speed: 4 } },
}

const clear: Call = {
  name: 'node_set_property',
  arguments: { node_path: 'Player', property: 'stream', value: null },
}

/** Every refusal, each triggered through its interface. */
const messages: Readonly<Record<string, () => Promise<string>>> = {
  'mcp call: a resource_write in a checkout without the extension': () =>
    refused('mcp call', { calls: [write] }, { 'tuning.tres': '[gd_resource format=3]\n' }),
  'mcp call: a node_set_property of null in a checkout without the extension': () =>
    refused('mcp call', { calls: [clear] }, {}),
}

it.each(Object.entries(messages))('%s names its fix', async (_, message) => {
  const text = await message()
  expect(text).not.toBe('')
  expect(text).toMatch(namesFix)
})

it('mcp call refuses a write needing the extension with SETUP_REQUIRED and writes nothing', async () => {
  const { ws } = make({ 'tuning.tres': '[gd_resource format=3]\n' })
  const ctx = { ws, env: ownEnv(), signal: new AbortController().signal }
  const call = defined(operations.get('mcp call')).handler(ctx, { calls: [write] })
  await expect(call).rejects.toMatchObject({ code: 'SETUP_REQUIRED' })
  await expect(call).rejects.toThrow('`godot-cli mcp addon --extension-only`')
  expect(Bun.spawnSync(['git', 'status', '--porcelain'], { cwd: ws.root }).stdout.toString()).toBe(
    '',
  )
})
