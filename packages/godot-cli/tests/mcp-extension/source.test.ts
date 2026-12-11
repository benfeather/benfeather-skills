// How an installed copy of an extension script compares with the shipped one.
import { expect, it } from 'vitest'

import { extensionSource } from '../../src/mcp-extension/source.ts'

it('a copy of the shipped body without its stamp is current', () => {
  const shipped = Buffer.from('extends RefCounted\n')
  expect(extensionSource(shipped, Buffer.from(shipped)).match).toBe('current')
})
