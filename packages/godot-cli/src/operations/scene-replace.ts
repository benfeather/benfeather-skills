// scene replace-instance: make an instanced node instance another scene in place. With the
// checkout's editor open it goes through godot-dev's toolkit extension
// (gd/mcp_extension/godot_dev_mcp_extension.gd), which it installs in the project first if needed;
// with none open it edits the .tscn's instance reference.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { ToolError } from 'dev-runtime'
import { z } from 'zod'

import { helperRoot } from '../core/config.ts'
import { localPath } from '../core/context.ts'
import { define, type Context } from '../core/operations.ts'
import { openEditors } from './editor.ts'
import { godotCall, type Call } from './mcp.ts'
import { replaceInstanceText, sceneUid, scenePaths } from './scene-replace-text.ts'

/** Where the extension lives in a project, and its source in godot-dev. */
export const extensionPath = 'addons/godot_dev_mcp/godot_dev_mcp_extension.gd'
const extensionSource = join(helperRoot, 'mcp_extension/godot_dev_mcp_extension.gd')
/** The extension's tool: its command godot_dev_editor.replace_instance, dots made underscores. */
export const replaceTool = 'godot_dev_editor_replace_instance'

interface Input {
  readonly scene: string
  readonly node: string
  readonly newScene: string
}

const resPath = (path: string) => (path.startsWith('res://') ? path : `res://${path}`)
const readIfPresent = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : undefined)

/** The calls that write the extension into the project, or none when its copy is current. */
export function extensionCalls(ctx: Context): Call[] {
  const source = readFileSync(extensionSource, 'utf8')
  if (readIfPresent(localPath(ctx.ws, extensionPath)) === source) return []
  const file = `res://${extensionPath}`
  return [
    { name: 'script_write', arguments: { file_path: file, content: source } },
    { name: 'editor_refresh', arguments: { file_paths: [file] } },
    { name: 'editor_wait_for_idle', arguments: { timeout_ms: 30_000 } },
    { name: 'script_check', arguments: { file_path: file } },
  ]
}

async function inEditor(ctx: Context, input: Input): Promise<unknown> {
  const install = extensionCalls(ctx)
  // A new extension registers its tool when the toolkit next lists extensions, which a fresh bridge
  // session does as it connects: the install and the replacement are two sessions.
  if (install.length > 0) await godotCall(ctx, install)
  const scene = resPath(input.scene)
  const results = await godotCall(ctx, [
    { name: 'scene_open', arguments: { file_path: scene } },
    { name: 'editor_wait_for_idle', arguments: { timeout_ms: 30_000 } },
    {
      name: replaceTool,
      arguments: { scene, node_path: input.node, new_scene: resPath(input.newScene) },
    },
  ])
  return {
    route: 'editor',
    extensionInstalled: install.length > 0 ? extensionPath : null,
    results,
  }
}

function inText(ctx: Context, input: Input): unknown {
  const file = localPath(ctx.ws, input.scene, true)
  if (!file.endsWith('.tscn'))
    throw new ToolError('INVALID_ARGUMENT', `${input.scene} is not a text scene (.tscn).`)
  const target = localPath(ctx.ws, input.newScene, true)
  const targetText = target.endsWith('.tscn') ? readFileSync(target, 'utf8') : undefined
  const uid = sceneUid(targetText, readIfPresent(`${target}.import`))
  const edit = replaceInstanceText(
    readFileSync(file, 'utf8'),
    input.node,
    resPath(input.newScene),
    uid,
  )
  writeFileSync(file, edit.text)
  const paths = targetText === undefined ? undefined : scenePaths(targetText)
  return {
    route: 'text',
    previous: edit.previous,
    instance: resPath(input.newScene),
    overrides: edit.overrides,
    // Godot drops an override whose node the new scene lacks when it next loads the scene.
    lost: paths === undefined ? null : edit.overrides.filter((path) => !paths.has(path)),
  }
}

/** Replaces the node's instanced scene through the open editor, or in the .tscn without one. */
export async function replaceInstance(ctx: Context, input: Input): Promise<unknown> {
  return openEditors(ctx.ws).length > 0 ? inEditor(ctx, input) : inText(ctx, input)
}

define({
  name: 'scene replace-instance',
  description: `Make an instanced node instance another scene in place, as the editor's Replace with Branch Scene does, keeping its name, index in the parent, owner and groups. With this checkout's editor open, godot-dev's toolkit extension does it there (first installing ${extensionPath}, which the project commits, when absent or stale): it keeps the instance root's transform, property overrides and editable children at paths the new scene also has, children added under the instance and persistent signal connections, saves the scene, clears its undo history, and lists in lost what it couldn't keep. With no editor open it edits the .tscn's instance reference (route text), leaving the scene's override entries, which Godot drops on load where the new scene lacks the node (lost lists them when the new scene is a .tscn).`,
  schema: z
    .object({
      scene: z.string().describe('The scene holding the node, as a relative or res:// path.'),
      node: z
        .string()
        .min(1)
        .describe('The instanced node, as a path from the scene root, such as Gun/Model.'),
      newScene: z
        .string()
        .describe('The scene the node instances instead (.tscn, .scn or an imported .glb).'),
    })
    .strict(),
  positional: ['scene', 'node', 'newScene'],
  job: true,
  exclusive: true,
  handler: replaceInstance,
})
