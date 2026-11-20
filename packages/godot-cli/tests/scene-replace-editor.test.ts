// scene replace-instance's editor route: the bridge calls it makes, and the scene's state each failure
// names, with godotCall replaced, as a fake editor can't host the toolkit.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { ToolError } from 'dev-runtime'
import { afterEach, expect, it, vi } from 'vitest'

import { extensionPath } from '../src/operations/mcp-extension.ts'
import type { Call } from '../src/operations/mcp.ts'
import { editorProject } from './editor-project.ts'
import { humanEditor } from './fakes.ts'
import { inProcess } from './in-process.ts'

const replaceTool = 'godot_dev_editor_replace_instance'
const saveTool = 'godot_dev_editor_save_scene'

const calls: Call[][] = []
/**
 * The call the fake bridge fails, as the real one does: recording the calls up to it, then
 * stopping.
 */
let failing: string | null = null
let transportFails = false
vi.mock(import('../src/operations/mcp.ts'), async (original) => ({
  ...(await original()),
  godotCall: vi.fn<(ctx: unknown, batch: readonly Call[]) => Promise<unknown>>((_ctx, batch) => {
    calls.push([...batch])
    // godotCall is async, so it fails by rejecting.
    if (transportFails)
      return Promise.reject(new ToolError('MCP_TRANSPORT_FAILED', 'no result', { log: 'x' }))
    const results = []
    for (const call of batch) {
      const text = call.name === failing ? `{"error":"${call.name} broke."}` : '{"valid":true}'
      results.push({ name: call.name, result: { content: [{ text }] } })
      if (call.name === failing) {
        const details = { ok: false, error: `Error: ${call.name} failed`, results }
        return Promise.reject(new ToolError('MCP_TOOL_FAILED', details.error, details))
      }
    }
    return Promise.resolve(results)
  }),
}))

const cleanup: (() => void)[] = []
afterEach(() => {
  calls.length = 0
  failing = null
  transportFails = false
  for (const close of cleanup.splice(0).toReversed()) close()
})

const level = `[gd_scene format=3 uid="uid://level"]

[ext_resource type="PackedScene" uid="uid://gun" path="res://gun.tscn" id="1_gun"]

[node name="Level" type="Node3D"]

[node name="Gun" parent="." instance=ExtResource("1_gun")]
`

const rifle = `[gd_scene format=3 uid="uid://rifle"]

[node name="Rifle" type="Node3D"]
`

/** A project with the current extension installed and an editor open on it. */
async function editorOpen() {
  const { root, f } = editorProject(
    (close) => {
      cleanup.push(close)
    },
    { 'level.tscn': level, 'gun.tscn': rifle, 'rifle.tscn': rifle },
  )
  const shipped = join(import.meta.dirname, '../gd/mcp_extension/godot_dev_mcp_extension.gd')
  mkdirSync(dirname(join(root, extensionPath)), { recursive: true })
  writeFileSync(join(root, extensionPath), readFileSync(shipped, 'utf8'))
  await humanEditor(f, root)
  const input = { scene: 'level.tscn', node: 'Gun', newScene: 'rifle.tscn' }
  return () => inProcess(root, 'scene replace-instance', input, f.env())
}

it('saves through the extension, bound to the scene and the replacement it made', async () => {
  const replace = await editorOpen()
  const result = await replace()
  expect(result.error).toBeNull()
  const batch = calls[0] ?? []
  const bound = { scene: 'res://level.tscn', node_path: 'Gun', new_scene: 'res://rifle.tscn' }
  expect(batch.map((call) => call.name).slice(-2)).toEqual([replaceTool, saveTool])
  expect(batch.find((call) => call.name === saveTool)?.arguments).toEqual(bound)
  expect(batch.map((call) => call.name)).not.toContain('editor_save_scene')
})

it('says the scene is unchanged when the replacement fails', async () => {
  const replace = await editorOpen()
  failing = replaceTool
  const result = await replace()
  expect(result.error?.code).toBe('REPLACE_FAILED')
  expect(result.error?.message).toContain('res://level.tscn is unchanged')
  expect(result.error?.message).toContain(`${replaceTool} broke.`)
})

it('says the replacement is made but unsaved when the save fails', async () => {
  const replace = await editorOpen()
  failing = saveTool
  const result = await replace()
  expect(result.error?.code).toBe('SAVE_FAILED')
  expect(result.error?.message).toMatch(/made in the editor but res:\/\/level\.tscn is not saved/u)
})

it("says the scene's state is unknown when the bridge returns nothing", async () => {
  const replace = await editorOpen()
  transportFails = true
  const result = await replace()
  expect(result.error?.code).toBe('EDITOR_STATE_UNKNOWN')
})

it('passes on a failure before the replacement as it is', async () => {
  const replace = await editorOpen()
  failing = 'scene_open'
  const result = await replace()
  expect(result.error?.code).toBe('MCP_TOOL_FAILED')
})
