// mcp call sends every node_set_property but a null's clear through godot-cli's extension, which
// checks a struct property's value before the toolkit's own sets it, in single and batch mode alike.
import { expect, it } from 'vitest'

import { extensionRoutes } from '../../src/mcp/extension-routes.ts'
import { nodeSetRoute } from '../../src/mcp/node-set-route.ts'

const setTool = 'godot_cli_editor_set_property'
const literal = 'Vector3(2.3, 2.2, 1.08)'

it("a single or batch node_set_property goes to the extension's set, its arguments as they came", () => {
  const single = { node_path: 'Shape', property: 'shape:size', value: literal }
  const batch = { batch: [single, { node_path: 'Screen', property: 'position', value: literal }] }
  const { calls, probes } = nodeSetRoute([
    { name: 'node_set_property', arguments: single },
    { name: 'node_set_property', arguments: batch },
  ])
  expect(calls).toEqual([
    { name: setTool, arguments: single },
    { name: setTool, arguments: batch },
  ])
  expect(probes.map(({ name }) => name)).toEqual([setTool])
})

it('every other call goes on unchanged and needs no extension', () => {
  const calls = [{ name: 'node_get_property', arguments: { node_path: 'A', property: 'position' } }]
  expect(nodeSetRoute(calls)).toEqual({ calls, probes: [] })
})

it("a null for one property still goes to the extension's clear", () => {
  const call = {
    name: 'node_set_property',
    arguments: { node_path: 'A', property: 'stream', value: null },
  }
  const { calls } = extensionRoutes([call], () => true)
  expect(calls.map(({ name }) => name)).toEqual(['godot_cli_editor_clear_property'])
})
