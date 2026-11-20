// scene replace-instance's editor route: the bridge calls it makes, and the scene's state each failure
// names. The relay's process is faked at run, as a fake editor can't host the toolkit: it writes the
// report the relay writes and ends as the real process does, so godotCall's own error codes reach the
// route.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { ToolError, type ProcessResult } from 'dev-runtime'
import { afterEach, expect, it, vi } from 'vitest'

import { extensionPath } from '../../src/mcp-extension/mcp-extension.ts'
import type { Call, Report, Request } from '../../src/workers/mcp.ts'
import { editorProject } from '../support/editor-project.ts'
import { humanEditor } from '../support/fakes.ts'
import { inProcess } from '../support/in-process.ts'

const replaceTool = 'godot_dev_editor_replace_instance'
const saveTool = 'godot_dev_editor_save_scene'

const calls: Call[][] = []
/**
 * How the fake relay ends a call other than with success: its result's JSON, no result (a timeout,
 * a closed connection or an abort), or a JSON-RPC error answer.
 */
type Ending = { readonly text: string } | 'unanswered' | 'rpc-error'
/**
 * The calls the fake relay ends other than with success; it stops at the first, as the real one
 * does.
 */
const endings = new Map<string, Ending>()
/**
 * How a session's relay process ends, by the first tool its batch calls: by itself, killed before
 * it reports, cancelled, timed out, over its memory limit, or by itself with a file that isn't a
 * report. Unset, it ends by itself.
 */
type ProcessEnd = 'killed' | 'aborted' | 'timed-out' | 'over-memory' | 'no-connection' | 'garbled'
const processEnds = new Map<string, ProcessEnd>()
const success = (name: string) =>
  name === replaceTool ? '{"success":true,"replacement":"42"}' : '{"success":true,"valid":true}'

/** The report the relay writes for a batch, as it ends each call. */
function relayReport(batch: readonly Call[]): Report {
  const results: Report['results'][number][] = []
  for (const call of batch) {
    const ending = endings.get(call.name)
    if (ending === 'unanswered')
      return { ok: false, error: 'Error: aborted', results, attempted: call.name }
    if (ending === 'rpc-error') return { ok: false, error: 'McpError: -32602', results }
    results.push({
      name: call.name,
      result: { content: [{ type: 'text', text: ending?.text ?? success(call.name) }] },
    })
    if (ending !== undefined) return { ok: false, error: `Error: ${call.name} failed`, results }
  }
  return { ok: true, results }
}

/** The relay's process for one session: writes its report, unless killed first, and ends as told. */
function fakeRelay(command: readonly string[]): ProcessResult {
  const [, , requestPath = '', output = ''] = command
  const batch = (JSON.parse(readFileSync(requestPath, 'utf8')) as Request).calls
  calls.push([...batch])
  const end = processEnds.get(batch[0]?.name ?? '')
  const report =
    end === 'no-connection' ? { ok: false, error: 'connect', results: [] } : relayReport(batch)
  if (end === 'garbled') {
    writeFileSync(output, JSON.stringify({ ok: true }))
    return { command, output: '', log: null, timedOut: false, exitCode: 0 }
  }
  const result = { command, output: '', log: null, timedOut: end === 'timed-out' }
  if (end === 'killed') return { ...result, exitCode: 137 }
  if (end === 'over-memory') throw new ToolError('MEMORY_LIMIT', 'The relay used too much memory.')
  writeFileSync(output, JSON.stringify(report))
  if (end === 'aborted') throw new DOMException('This operation was aborted', 'AbortError')
  return { ...result, exitCode: report.ok ? 0 : 1 }
}

vi.mock(import('dev-runtime'), async (original) => {
  const actual = await original()
  return {
    ...actual,
    run: vi.fn<typeof actual.run>((command, options) =>
      command[1]?.endsWith('src/workers/mcp.ts') === true
        ? new Promise((resolve) => {
            resolve(fakeRelay(command))
          })
        : actual.run(command, options),
    ),
  }
})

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
  processEnds.clear()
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
  const shipped = join(import.meta.dirname, '../../gd/mcp_extension/godot_dev_mcp_extension.gd')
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

/**
 * Ends the session whose batch starts with the first tool as told, the call in flight unanswered
 * when the relay lives to report it.
 */
function relayEnds(first: string, end: ProcessEnd, inFlight: string): void {
  processEnds.set(first, end)
  if (end === 'aborted' || end === 'timed-out') endings.set(inFlight, 'unanswered')
}

it.each([
  ['killed before it reports', 'killed'],
  ['cancelled while the replacement runs', 'aborted'],
  ['timed out while the replacement runs', 'timed-out'],
  ['over its memory limit', 'over-memory'],
] as const)(
  "says the scene's state is unknown when the replace session's relay is %s",
  async (_case, end) => {
    const replace = await editorOpen()
    relayEnds('scene_open', end, replaceTool)
    const result = await replace()
    expect(result.error?.code).toBe('EDITOR_STATE_UNKNOWN')
    expect(calls.flat().map((call) => call.name)).not.toContain(saveTool)
  },
)

it.each([
  [
    'cancelled while the scene opens',
    () => {
      relayEnds('scene_open', 'aborted', 'scene_open')
    },
  ],
  [
    "didn't open the scene",
    () => {
      endings.set('scene_open', { text: '{"success":false,"error":"No such scene."}' })
    },
  ],
  [
    'had its replacement refused as a JSON-RPC error',
    () => {
      endings.set(replaceTool, 'rpc-error')
    },
  ],
])('says the scene is unchanged when the replace session %s', async (_case, arrange) => {
  const replace = await editorOpen()
  arrange()
  const result = await replace()
  expect(result.error?.code).toBe('REPLACE_FAILED')
  expect(result.error?.message).toContain('res://level.tscn is unchanged')
})

it.each([
  ['killed before it reports', 'killed'],
  ['cancelled', 'aborted'],
  ['over its memory limit', 'over-memory'],
  ['unable to reach the editor', 'no-connection'],
  ['ended with a file that is not a report', 'garbled'],
] as const)(
  "says the scene's state is unknown when the save session's relay is %s",
  async (_case, end) => {
    // The replace session's report says ok; a save session that writes none mustn't read it.
    const replace = await editorOpen()
    relayEnds(saveTool, end, saveTool)
    const result = await replace()
    expect(result.error?.code).toBe('EDITOR_STATE_UNKNOWN')
  },
)
