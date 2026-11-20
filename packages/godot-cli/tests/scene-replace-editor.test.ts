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
/** How the fake bridge ends a call: its result's JSON, or no result at all. */
type Ending = { readonly text: string } | 'unanswered'
/**
 * The calls the fake bridge ends other than with success; it stops at the first, as the real one
 * does.
 */
const endings = new Map<string, Ending>()
let transportFails = false
const success = (name: string) =>
  name === replaceTool ? '{"success":true,"replacement":"42"}' : '{"success":true,"valid":true}'

vi.mock(import('../src/operations/mcp.ts'), async (original) => ({
  ...(await original()),
  godotCall: vi.fn<(ctx: unknown, batch: readonly Call[]) => Promise<unknown>>((_ctx, batch) => {
    calls.push([...batch])
    // godotCall is async, so it fails by rejecting.
    if (transportFails)
      return Promise.reject(new ToolError('MCP_TRANSPORT_FAILED', 'no result', { log: 'x' }))
    const results = []
    for (const call of batch) {
      const ending = endings.get(call.name)
      if (ending === 'unanswered') {
        const details = { ok: false, error: 'timed out', results, attempted: call.name }
        return Promise.reject(new ToolError('MCP_TOOL_FAILED', details.error, details))
      }
      results.push({
        name: call.name,
        result: { content: [{ text: ending?.text ?? success(call.name) }] },
      })
      if (ending !== undefined) {
        const details = { ok: false, error: `Error: ${call.name} failed`, results }
        return Promise.reject(new ToolError('MCP_TOOL_FAILED', details.error, details))
      }
    }
    return Promise.resolve(results)
  }),
}))

/** An extension failure as the toolkit passes it on, its scene state leading its hint. */
const failure = (code: string, sceneState?: string) => ({
  text: JSON.stringify({
    success: false,
    code,
    error: `${code} broke.`,
    hint: sceneState === undefined ? 'Retry.' : `scene_state: ${sceneState}. Retry.`,
  }),
})

const cleanup: (() => void)[] = []
afterEach(() => {
  calls.length = 0
  endings.clear()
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

it('saves through the extension, bound to the scene and the exact replacement it made', async () => {
  const replace = await editorOpen()
  const result = await replace()
  expect(result.error).toBeNull()
  const batch = calls.flat()
  const bound = { scene: 'res://level.tscn', node_path: 'Gun', new_scene: 'res://rifle.tscn' }
  expect(batch.map((call) => call.name).slice(-2)).toEqual([replaceTool, saveTool])
  expect(batch.find((call) => call.name === saveTool)?.arguments).toEqual({
    ...bound,
    replacement: '42',
  })
  expect(batch.map((call) => call.name)).not.toContain('editor_save_scene')
})

it('says the scene is unchanged only when the extension confirms it', async () => {
  const replace = await editorOpen()
  endings.set(replaceTool, failure('FAILED', 'unchanged'))
  const result = await replace()
  expect(result.error?.code).toBe('REPLACE_FAILED')
  expect(result.error?.message).toContain('res://level.tscn is unchanged')
  expect(result.error?.message).toContain('FAILED broke.')
  expect(calls.flat().map((call) => call.name)).not.toContain(saveTool)
})

it('says the replacement is made but unsaved only when the extension confirms it', async () => {
  const replace = await editorOpen()
  endings.set(saveTool, failure('SAVE_FAILED', 'replaced_unsaved'))
  const result = await replace()
  expect(result.error?.code).toBe('SAVE_FAILED')
  expect(result.error?.message).toMatch(/made in the editor but res:\/\/level\.tscn is not saved/u)
})

it.each([
  ['a replacement whose undo failed', replaceTool, failure('INVALID_STATE', 'unknown')],
  [
    'a save refused after the replacement was undone',
    saveTool,
    failure('INVALID_STATE', 'unknown'),
  ],
  ['a replacement the toolkit failed without a state', replaceTool, failure('TIMEOUT')],
  ['a replacement with no result', replaceTool, 'unanswered' as const],
  ['a save with no result', saveTool, 'unanswered' as const],
  ['a replacement that returned no id', replaceTool, { text: '{"success":true}' }],
])("says the scene's state is unknown after %s", async (_case, tool, ending) => {
  const replace = await editorOpen()
  endings.set(tool, ending)
  const result = await replace()
  expect(result.error?.code).toBe('EDITOR_STATE_UNKNOWN')
})

it("says the scene's state is unknown when the bridge returns nothing", async () => {
  const replace = await editorOpen()
  transportFails = true
  const result = await replace()
  expect(result.error?.code).toBe('EDITOR_STATE_UNKNOWN')
})

it('passes on a failure before the replacement was sent as it is', async () => {
  const replace = await editorOpen()
  endings.set('scene_open', 'unanswered')
  expect((await replace()).error?.code).toBe('MCP_TOOL_FAILED')
  endings.set('scene_open', failure('NO_SCENE'))
  expect((await replace()).error?.code).toBe('MCP_TOOL_FAILED')
})
