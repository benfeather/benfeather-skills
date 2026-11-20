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

/** A failed godotCall's details: the calls with a result, and the call sent without one, if any. */
const failedCalls = z.object({ results: callResults, attempted: z.string().optional() })

/** The fields of the extension's JSON result that say how a call ended. */
const outcome = z.looseObject({
  error: z.string().optional(),
  hint: z.string().optional(),
  replacement: z.string().optional(),
})

/** The extension's JSON result of a call, or {} when its text isn't one. */
function outcomeOf(text: string | undefined): z.infer<typeof outcome> {
  try {
    return outcome.safeParse(JSON.parse(text ?? '')).data ?? {}
  } catch {
    return {}
  }
}

/**
 * The scene state a failure's hint leads with ("scene_state: unchanged. ..."): the toolkit passes
 * on only a failure's success, error, code and hint.
 */
const sceneState = (hint: string | undefined) => /^scene_state: (\w+)\./u.exec(hint ?? '')?.[1]

const unknownState = (scene: SceneFile, said: string, details: unknown) =>
  new ToolError(
    'EDITOR_STATE_UNKNOWN',
    `The editor didn't confirm the state of ${scene.res}, which may be replaced, saved or not: ${said} Check it in the editor.`,
    details,
  )

/**
 * Each extension call's failure that confirms a scene state: the state its hint must name, and the
 * code and message it then gives.
 */
const confirmedFailures: Partial<
  Record<string, { readonly state: string; readonly fail: (res: string, said: string) => string[] }>
> = {
  [replaceTool]: {
    state: 'unchanged',
    fail: (res, said) => ['REPLACE_FAILED', `${res} is unchanged: ${said}`],
  },
  [saveTool]: {
    state: 'replaced_unsaved',
    fail: (res, said) => [
      'SAVE_FAILED',
      `The replacement is made in the editor but ${res} is not saved: ${said} Save it there, or undo the replacement.`,
    ],
  },
}

/**
 * The editor route's failure, naming the scene's state only where the extension confirmed it:
 * unchanged after a failed replacement, replaced but unsaved after a failed save, and unknown
 * otherwise. A failure before the replacement was sent passes as it is.
 */
function editorFailure(error: Readonly<ToolError>, scene: SceneFile): ToolError {
  if (error.code === 'MCP_TRANSPORT_FAILED')
    return unknownState(scene, 'the editor bridge returned no result.', error.details)
  const { results = [], attempted } = failedCalls.safeParse(error.details).data ?? {}
  const last = results.at(-1)
  const confirmed = confirmedFailures[attempted ?? last?.name ?? '']
  if (confirmed === undefined) return error
  if (attempted !== undefined)
    return unknownState(scene, `${attempted} returned no result.`, error.details)
  const ended = outcomeOf(last?.result?.content[0]?.text)
  const said = ended.error ?? error.message
  if (sceneState(ended.hint) !== confirmed.state) return unknownState(scene, said, error.details)
  const [code = 'EDITOR_STATE_UNKNOWN', message = said] = confirmed.fail(scene.res, said)
  return new ToolError(code, message, error.details)
}

/** Makes a batch of bridge calls, its failure mapped to the scene's state. */
function editorCalls(ctx: Context, scene: SceneFile, calls: readonly Call[]): Promise<unknown> {
  return godotCall(ctx, calls).catch((error: unknown) => {
    throw error instanceof ToolError ? editorFailure(error, scene) : error
  })
}

/** The replacement id the extension's replace_instance returned, last in its batch. */
function replacementOf(results: unknown, scene: SceneFile): string {
  const replaced = callResults.safeParse(results).data?.at(-1)
  const id = outcomeOf(replaced?.result?.content[0]?.text).replacement
  if (replaced?.name !== replaceTool || id === undefined)
    throw unknownState(scene, `${replaceTool} returned no replacement id.`, { results })
  return id
}

async function inEditor(ctx: Context, scene: SceneFile, node: string, target: SceneFile) {
  const source = extensionSource()
  const state = extensionState(ctx.ws.root, source)
  const install = extensionCalls(state, source)
  // A new extension registers its tool when the toolkit next lists extensions, which a fresh bridge
  // session does as it connects: the install and the replacement are two sessions.
  if (install.length > 0) assertCompiles(await godotCall(ctx, install))
  const bound = { scene: scene.res, node_path: node, new_scene: target.res }
  const replaced = await editorCalls(ctx, scene, [
    { name: 'scene_open', arguments: { file_path: scene.res } },
    { name: 'editor_wait_for_idle', arguments: { timeout_ms: 30_000 } },
    { name: replaceTool, arguments: bound },
  ])
  // The save is bound to the exact replacement made, and refuses once it is undone or changed.
  const replacement = replacementOf(replaced, scene)
  const saved = await editorCalls(ctx, scene, [
    { name: saveTool, arguments: { ...bound, replacement } },
  ])
  return {
    route: 'editor',
    extensionInstalled: install.length > 0 ? extensionPath : null,
    extensionNote: extensionNotes[state] ?? null,
    results: [replaced, saved].flat(),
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
  description: `Make an instanced node instance another scene in place, as the editor's Replace with Branch Scene does, keeping its name, index in the parent, owner and groups. With this checkout's editor open, godot-dev's toolkit extension does it there (first installing ${extensionPath}, which the project commits, when absent or older; a newer or edited copy is left alone): as one undoable action, recorded only once every step took (otherwise undone), it keeps the instance root's effective transform and what the scene authored at paths the new scene also has (property overrides, node references, groups, editable children, added children, connections with their binds and flags), points the scene's other node references into the instance at the new nodes, then saves that exact replacement and checks the written file, and lists in lost what it couldn't keep; it refuses a scene with unsaved changes (Godot 4.7+), a new scene that is the old one or is or depends on the scene, an added child whose name the new scene already has there, and a connection the new scene already makes with other binds or flags. A failure names the scene's state where the editor confirms it: REPLACE_FAILED leaves it unchanged, SAVE_FAILED leaves the replacement made but unsaved in the editor, and EDITOR_STATE_UNKNOWN means it couldn't be confirmed (a call with no result, or an undo between the replacement and its save); check the scene in the editor then. With no editor open it edits the .tscn's instance reference (route text), leaving the scene's entries under the node, which Godot drops on load where the new scene lacks their path: lost lists those when the new scene is a .tscn, and is 'unknown' for a .scn or imported scene. Off Linux only editors godot-dev started are seen, so close an editor opened by hand before the text route runs.`,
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
