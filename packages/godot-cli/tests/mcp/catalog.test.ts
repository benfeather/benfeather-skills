// mcp catalog, read from the pinned server without a bridge, and mcp script-write's refusals before one.
import { expect, it } from 'vitest'
import { z } from 'zod'

import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { useFixtures } from '../support/fixtures.ts'

await loadOperations()

const fixture = useFixtures()

it('mcp catalog lists every tool, or describes the one named, or names one it lacks', async () => {
  const root = fixture({ 'project.godot': '[application]\n' }).ws.root
  const all = await execute('mcp catalog', {}, root)
  expect(z.array(z.unknown()).parse(all.data).length).toBeGreaterThan(1)
  const one = await execute('mcp catalog', { tool: 'editor_refresh' }, root)
  expect(one.data).toMatchObject([{ name: 'editor_refresh' }])
  const none = await execute('mcp catalog', { tool: 'no_such_tool' }, root)
  expect(none.error?.code).toBe('MCP_TOOL_NOT_FOUND')
})

it('mcp script-write refuses a target that is not a script, and a call naming none', async () => {
  const f = fixture({ 'project.godot': '[application]\n', 'a.gd': 'extends Node\n' })
  const notScript = await execute('mcp script-write', { pairs: ['a.gd', 'b.txt'] }, f.ws.root)
  expect(notScript.error).toMatchObject({
    code: 'INVALID_ARGUMENT',
    message: 'b.txt is not a .gd script.',
  })
  const none = await execute('mcp script-write', {}, f.ws.root)
  expect(none.error?.message).toContain('Name at least one script')
})
