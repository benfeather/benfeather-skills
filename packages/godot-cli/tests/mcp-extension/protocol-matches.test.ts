// Whether a toolkit's extensions_refresh reply registers the commands a caller will send, each with
// a schema that takes the call's arguments; any reply it can't read is no match.
import { expect, it } from 'vitest'

import { extensionProtocolMatches } from '../../src/mcp-extension/protocol-matches.ts'
import { clear, registryReply } from '../support/extension-project.ts'

const call = {
  name: 'godot_cli_editor_clear_property',
  arguments: { node_path: '.', property: 'x' },
}

/**
 * A reply whose extensions_refresh result is `result`.
 * @param result - The result.
 * @returns A reply whose extensions_refresh result is `result`.
 */
const replied = (result: unknown) => [{ name: 'extensions_refresh', result }]

it('a call with an argument the schema lacks does not match', () => {
  const extra = { ...call, arguments: { ...call.arguments, stray: 1 } }
  expect(extensionProtocolMatches(registryReply([clear]), [extra])).toBe(false)
})

it('a property may take one of several types', () => {
  const either = {
    ...clear,
    input_schema: {
      ...clear.input_schema,
      properties: { node_path: { type: ['string', 'null'] }, property: { type: 'string' } },
    },
  }
  const sent = { ...call, arguments: { node_path: null, property: 'x' } }
  expect(extensionProtocolMatches(registryReply([either]), [sent])).toBe(true)
})

it('an error reply, one with no text, text that is not JSON, or JSON without commands is no match', () => {
  const text = (body: string) => replied({ content: [{ text: body }] })
  for (const reply of [
    replied({ isError: true, content: [{ text: '{}' }] }),
    replied({ content: [] }),
    text('{ not json'),
    text('{"success":false}'),
  ])
    expect(extensionProtocolMatches(reply, [call])).toBe(false)
})
