// scene replace-instance: make an instanced node instance another scene in place. With the
// checkout's editor open it goes through godot-dev's toolkit extension (mcp-extension.ts), which it
// installs in the project first if needed; with none open it edits the .tscn's instance reference.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { relative } from 'node:path'

import { ToolError } from 'dev-runtime'
import { z } from 'zod'

import { localPath } from '../core/context.ts'
import { define, type Context } from '../core/operations.ts'
import { openEditors } from './editor.ts'
import {
  extensionPath,
  extensionSource,
  extensionState,
  replacesCopy,
  type ExtensionState,
} from './mcp-extension.ts'
import { godotCall, type Call } from './mcp.ts'
import { assertInstance, missingFrom, replaceInstanceText, sceneUid } from './scene-replace-text.ts'

/**
 * The extension's tools: its commands godot_dev_editor.replace_instance and .save_scene, dots made
 * underscores.
 */
const replaceTool = 'godot_dev_editor_replace_instance'
const saveTool = 'godot_dev_editor_save_scene'

type Input = {
  readonly scene: string
  readonly node: string
  readonly newScene: string
}

/** A scene file, by its path on disk and its res:// path. */
type SceneFile = {
  readonly file: string
  readonly res: string
}

const readIfPresent = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : null)

function sceneFile(ctx: Context, path: string): SceneFile {
  const file = localPath(ctx.ws, path, true)
  return { file, res: `res://${relative(ctx.ws.root, file)}` }
}

/** The new scene, refused unless it is a scene: .tscn, .scn, or a file Godot imports as one. */
function targetScene(ctx: Context, path: string): SceneFile {
  const target = sceneFile(ctx, path)
  const importer = /^importer="([^"]*)"/mu.exec(readIfPresent(`${target.file}.import`) ?? '')?.[1]
  if (!/\.(?:tscn|scn)$/u.test(target.file) && importer !== 'scene')
    throw new ToolError(
      'NOT_SCENE',
      `${path} is not a scene (.tscn, .scn, or imported as a scene).`,
    )
  return target
}

const extensionNotes: Partial<Record<ExtensionState, string>> = {
  newer: `${extensionPath} is newer than this godot-dev's; left alone.`,
  edited: `${extensionPath} differs from this godot-dev's at the same version; left alone.`,
}

/** The calls that write the extension into the project, when its copy is absent or older. */
function extensionCalls(state: ExtensionState, source: string): Call[] {
  if (!replacesCopy(state)) return []
  const file = `res://${extensionPath}`
  return [
    { name: 'script_write', arguments: { file_path: file, content: source } },
    { name: 'editor_refresh', arguments: { file_paths: [file] } },
    { name: 'editor_wait_for_idle', arguments: { timeout_ms: 30_000 } },
    { name: 'script_check', arguments: { file_path: file } },
  ]
}

/** The results of a batch of bridge calls, each by its tool's name. */
const callResults = z.array(
  z.looseObject({
    name: z.string(),
    result: z.looseObject({ content: z.array(z.looseObject({ text: z.string() })) }).optional(),
  }),
)

/** Throws when the install's script_check reports the extension doesn't compile in this editor. */
function assertCompiles(results: unknown): void {
  const check = callResults.safeParse(results).data?.find((entry) => entry.name === 'script_check')
  const text = check?.result?.content[0]?.text ?? '{}'
  if (/"valid":\s*false/u.test(text))
    throw new ToolError(
      'EXTENSION_INVALID',
      `${extensionPath} doesn't compile in this editor; its script_check said: ${text}`,
    )
}

/** A failed godotCall's details: the calls the bridge made before it stopped, the failed one last. */
const failedCalls = z.object({ results: callResults })

/**
 * The editor route's failure, saying what state the scene is in: unchanged when the replacement
 * failed, replaced but unsaved when the save did, unknown when the bridge returned nothing.
 */
function editorFailure(error: Readonly<ToolError>, scene: SceneFile): ToolError {
  if (error.code === 'MCP_TRANSPORT_FAILED')
    return new ToolError(
      'EDITOR_STATE_UNKNOWN',
      `The editor bridge returned no result, so ${scene.res} may be replaced but unsaved in the editor; check it there.`,
      error.details,
    )
  const results = failedCalls.safeParse(error.details).data?.results ?? []
  const failed = results.at(-1)
  const said = failed?.result?.content[0]?.text ?? error.message
  if (failed?.name === saveTool)
    return new ToolError(
      'SAVE_FAILED',
      `The replacement is made in the editor but ${scene.res} is not saved: ${said} Save it there, or undo the replacement.`,
      error.details,
    )
  if (failed?.name === replaceTool)
    return new ToolError('REPLACE_FAILED', `${scene.res} is unchanged: ${said}`, error.details)
  return error
}

async function inEditor(ctx: Context, scene: SceneFile, node: string, target: SceneFile) {
  const source = extensionSource()
  const state = extensionState(ctx.ws.root, source)
  const install = extensionCalls(state, source)
  // A new extension registers its tool when the toolkit next lists extensions, which a fresh bridge
  // session does as it connects: the install and the replacement are two sessions.
  if (install.length > 0) assertCompiles(await godotCall(ctx, install))
  const bound = { scene: scene.res, node_path: node, new_scene: target.res }
  // The bridge stops at the first call that fails, so the save runs only after a replacement that took,
  // and the extension's save refuses unless the edited scene is still this one, replaced.
  const results = await godotCall(ctx, [
    { name: 'scene_open', arguments: { file_path: scene.res } },
    { name: 'editor_wait_for_idle', arguments: { timeout_ms: 30_000 } },
    { name: replaceTool, arguments: bound },
    { name: saveTool, arguments: bound },
  ]).catch((error: unknown) => {
    throw error instanceof ToolError ? editorFailure(error, scene) : error
  })
  return {
    route: 'editor',
    extensionInstalled: install.length > 0 ? extensionPath : null,
    extensionNote: extensionNotes[state] ?? null,
    results,
  }
}

function inText(scene: SceneFile, node: string, target: SceneFile) {
  if (!scene.file.endsWith('.tscn'))
    throw new ToolError('INVALID_ARGUMENT', `${scene.res} is not a text scene (.tscn).`)
  const targetText = target.file.endsWith('.tscn') ? readFileSync(target.file, 'utf8') : null
  const uid = sceneUid(targetText, readIfPresent(`${target.file}.import`))
  const edit = replaceInstanceText(readFileSync(scene.file, 'utf8'), node, target.res, uid)
  writeFileSync(scene.file, edit.text)
  return {
    route: 'text',
    previous: edit.previous,
    instance: target.res,
    paths: edit.paths,
    // Godot drops an entry whose node the new scene lacks when it next loads the scene.
    lost: targetText === null ? 'unknown' : missingFrom(targetText, edit.paths),
  }
}

/** Replaces the node's instanced scene through the open editor, or in the .tscn without one. */
function replaceInstance(ctx: Context, input: Input): unknown {
  const scene = sceneFile(ctx, input.scene)
  const target = targetScene(ctx, input.newScene)
  // Checked here for a text scene so both routes refuse a missing or uninstanced node alike; the
  // extension's own check covers a .scn.
  if (scene.file.endsWith('.tscn')) assertInstance(readFileSync(scene.file, 'utf8'), input.node)
  return openEditors(ctx.ws).length > 0
    ? inEditor(ctx, scene, input.node, target)
    : inText(scene, input.node, target)
}

define({
  name: 'scene replace-instance',
  description: `Make an instanced node instance another scene in place, as the editor's Replace with Branch Scene does, keeping its name, index in the parent, owner and groups. With this checkout's editor open, godot-dev's toolkit extension does it there (first installing ${extensionPath}, which the project commits, when absent or older; a newer or edited copy is left alone): as one undoable action it keeps the instance root's effective transform and what the scene authored at paths the new scene also has (property overrides, node references, groups, editable children, added children, connections), then saves that scene, and lists in lost what it couldn't keep; it refuses a scene with unsaved changes (Godot 4.7+), a new scene that is or depends on the scene, and an added child whose name the new scene already has there. A failure names the scene's state: REPLACE_FAILED leaves it unchanged, SAVE_FAILED leaves the replacement made but unsaved in the editor. With no editor open it edits the .tscn's instance reference (route text), leaving the scene's entries under the node, which Godot drops on load where the new scene lacks their path: lost lists those when the new scene is a .tscn, and is 'unknown' for a .scn or imported scene. Off Linux only editors godot-dev started are seen, so close an editor opened by hand before the text route runs.`,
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
