import { expect, it } from 'vitest'

import { namespaceAt } from '../src/pid-namespace.ts'

it("names a namespace by its file's device and inode, and none where it can't be read", () => {
  expect(namespaceAt(import.meta.filename)).toMatch(/^\d+:\d+$/u)
  expect(namespaceAt('/nonexistent/ns/pid')).toBe('')
})
