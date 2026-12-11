// Calls checked against the catalogue before a bridge starts, and the paths calls name.
import { expect, it } from 'vitest'

import { callTargets } from '../../src/mcp/call-targets.ts'
import { checkCalls } from '../../src/mcp/check-calls.ts'

it('a key given to a tool that takes none names none as what it takes', () => {
  expect(() => {
    checkCalls(
      [{ name: 'editor_get_console' }],
      [{ name: 'editor_get_console', arguments: { limit: 1 } }],
    )
  }).toThrow(expect.objectContaining({ message: expect.stringContaining('takes none') as unknown }))
})

it('only res:// strings, however nested, are paths a call names', () => {
  const calls = [
    {
      name: 'x',
      arguments: { file: 'res://a.gd', note: 'plain', n: 3, list: [null, { deep: 'res://b/' }] },
    },
  ]
  expect(callTargets(calls)).toEqual(['a.gd', 'b'])
})
