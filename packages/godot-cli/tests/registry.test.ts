// The table that lets a command load its own operation alone.
import { expect, it, vi } from 'vitest'

import { operations } from '../src/core/operations.ts'
import { builtInNames, loadNamedOperation, loadOperations } from '../src/registry.ts'

it('words that name no built-in operation, or one that reads the others, load none', async () => {
  const lines = [[], ['help'], ['scene'], ['scene', 'nope'], ['verify'], ['job', 'start']]
  const loaded = await Promise.all(lines.map((words) => loadNamedOperation(words)))
  expect(new Set(loaded)).toEqual(new Set([false]))
  expect(operations.size).toBe(0)
})

it('a command loads the operation it names, and those named under it', async () => {
  expect(await loadNamedOperation(['format', 'a.gd'])).toBe(true)
  expect(operations.has('format')).toBe(true)
  expect(operations.has('format comments')).toBe(true)
  expect(operations.has('scene shot')).toBe(false)
})

it('the table names exactly the operations the modules define', async () => {
  await loadOperations()
  expect([...operations.keys()].toSorted()).toEqual([...builtInNames].toSorted())
})

it("each module's own load defines the operations the table gives it", async () => {
  const missing: string[] = []
  for (const name of builtInNames) {
    vi.resetModules()
    // oxlint-disable-next-line eslint/no-await-in-loop -- each load starts from an empty registry
    const fresh = await import('../src/registry.ts')
    // oxlint-disable-next-line eslint/no-await-in-loop -- as above
    if (!(await fresh.loadNamedOperation(name.split(' ')))) continue
    // oxlint-disable-next-line eslint/no-await-in-loop -- as above
    const registry = await import('../src/core/operations.ts')
    if (!registry.operations.has(name)) missing.push(name)
  }
  expect(missing).toEqual([])
})
