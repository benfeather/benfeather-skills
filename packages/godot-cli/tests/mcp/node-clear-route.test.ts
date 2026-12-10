// mcp call sends a node_set_property of null through godot-cli's extension, which clears the
// property as the inspector's Clear does; the toolkit's own refuses null with SET_FAILED.
import { expect, it } from 'vitest'

import { nodeClearRoute } from '../../src/mcp/node-clear-route.ts'

const clearTool = 'godot_cli_editor_clear_property'

it("a null for one property goes to the extension's clear", () => {
  const call = {
    name: 'node_set_property',
    arguments: { node_path: 'Muzzle/Shot', property: 'stream', value: null },
  }
  expect(nodeClearRoute([call])).toEqual({
    calls: [{ name: clearTool, arguments: { node_path: 'Muzzle/Shot', property: 'stream' } }],
    probes: [{ name: clearTool, arguments: { node_path: '', property: '' } }],
  })
})

it('a value, a batch, a sub-property path and every other call go on unchanged and need no extension', () => {
  const calls = [
    { name: 'node_set_property', arguments: { node_path: 'A', property: 'volume_db', value: 0 } },
    { name: 'node_set_property', arguments: { node_path: 'A', property: 'stream' } },
    { name: 'node_set_property', arguments: { node_path: 'A', property: 'a:b', value: null } },
    { name: 'node_set_property', arguments: { node_path: 'A', property: 'a/b', value: null } },
    { name: 'node_set_property', arguments: { batch: [{ node_path: 'A', value: null }] } },
    { name: 'scene_save', arguments: { value: null } },
  ]
  expect(nodeClearRoute(calls)).toEqual({ calls, probes: [] })
})
