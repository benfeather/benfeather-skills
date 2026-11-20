// mcp call sends resource_write through godot-dev's extension, which answers success only for a
// write that landed; the toolkit's own resource_write creates a missing file first.
import { expect, it } from 'vitest'

import { resourceWriteRoute } from '../../src/mcp/resource-write-route.ts'

const writeTool = 'godot_dev_editor_resource_write'
const properties = { 'shader_parameter/tint': 'Color(0.86, 0.8, 0.71, 1)' }
const existing = (path: string) => path === 'res://mat.tres'

it("a write to an existing file goes to the extension's resource_write", () => {
  const call = { name: 'resource_write', arguments: { file_path: 'res://mat.tres', properties } }
  expect(resourceWriteRoute([call], existing)).toEqual({
    calls: [{ name: writeTool, arguments: { file_path: 'res://mat.tres', properties } }],
    probes: [{ name: writeTool, arguments: { file_path: '', properties: {} } }],
  })
})

it("a new file is created by the toolkit's resource_write, then written by the extension's", () => {
  const args = { file_path: 'res://new.tres', type: 'ShaderMaterial', properties }
  const { calls } = resourceWriteRoute([{ name: 'resource_write', arguments: args }], existing)
  expect(calls).toEqual([
    { name: 'resource_write', arguments: { file_path: 'res://new.tres', type: 'ShaderMaterial' } },
    { name: writeTool, arguments: { file_path: 'res://new.tres', properties } },
  ])
})

it('a call that sets no property, and every other call, go on unchanged and need no extension', () => {
  const calls = [
    { name: 'resource_write', arguments: { file_path: 'res://new.tres', type: 'Resource' } },
    { name: 'resource_write', arguments: { file_path: 'res://mat.tres', properties: {} } },
    { name: 'editor_refresh', arguments: {} },
  ]
  expect(resourceWriteRoute(calls, existing)).toEqual({ calls, probes: [] })
})

it('a type given for an existing file goes to the extension, which warns that the file keeps its own', () => {
  const args = { file_path: 'res://mat.tres', type: 'Resource', properties }
  const { calls } = resourceWriteRoute([{ name: 'resource_write', arguments: args }], existing)
  expect(calls).toEqual([{ name: writeTool, arguments: args }])
})
