// scene replace-instance: make an instanced node instance another scene in place. With the
// checkout's editor open it goes through godot-dev's toolkit extension (mcp-extension.ts), which it
// installs in the project first if needed; with none open it edits the .tscn's instance reference.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { relative } from 'node:path'

import { ToolError } from 'dev-runtime'

import { localPath } from '../core/context.ts'
import { define, z, type Context } from '../core/operations.ts'
import { openEditors } from './editor.ts'
import { installMcpExtension, type ExtensionScripts } from './install-mcp-extension.ts'
import { extensionPath } from './mcp-extension.ts'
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

/** The calls that write and compile the extension in the editor. */
function extensionCalls(scripts: ExtensionScripts): Call[] {
  return [
    ...scripts.map(({ path, source }) => ({
      name: 'script_write',
      arguments: { file_path: `res://${path}`, content: source },
    })),
    {
      name: 'editor_refresh',
      arguments: { file_paths: scripts.map(({ path }) => `res://${path}`) },
    },
    { name: 'editor_wait_for_idle', arguments: { timeout_ms: 30_000 } },
    ...scripts.map(({ path }) => ({
      name: 'script_check',
      arguments: { file_path: `res://${path}` },
    })),
  ]
}

/** The results of a batch of bridge calls, each by its tool's name. */
const callResults = z.array(
  z.looseObject({
    name: z.string(),
    result: z.looseObject({ content: z.array(z.looseObject({ text: z.string() })) }).optional(),
  }),
)

/** Throws when a script_check reports a script of the install doesn't compile in this editor. */
function assertCompiles(results: unknown, scripts: ExtensionScripts): void {
  // The batch checks the scripts in order, so the nth script_check result is the nth script's.
  const failed = (callResults.safeParse(results).data ?? [])
    .filter((entry) => entry.name === 'script_check')
    .map((entry, index) => ({
      path: scripts[index]?.path,
      text: entry.result?.content[0]?.text ?? '{}',
    }))
    .find(({ text }) => /"valid":\s*false/u.test(text))
  if (failed !== undefined)
    throw new ToolError(
      'EXTENSION_INVALID',
      `${failed.path ?? extensionPath} doesn't compile in this editor; its script_check said: ${failed.text}`,
    )
}

/** A failed godotCall's report: the calls with a result, and the call sent without one, if any. */
const failedCalls = z.object({ results: callResults, attempted: z.string().optional() })

/** The fields of the extension's JSON result that say how a call ended. */
const outcome = z.looseObject({
  error: z.string().optional(),
  hint: z.string().optional(),
  replacement: z.string().optional(),
})

type Outcome = Readonly<z.infer<typeof outcome>>

/** The extension's JSON result of a call, or {} when its text isn't one. */
function outcomeOf(text: string | undefined): Outcome {
  try {
    return outcome.safeParse(JSON.parse(text ?? '')).data ?? {}
  } catch {
    return {}
  }
}

/** A failed batch's report: the call sent without a result, if any, and each result by its tool. */
type BatchReport = {
  readonly attempted: string | undefined
  readonly outcomes: ReadonlyMap<string, Outcome>
}

/** A failed bridge session's report, or undefined when the error carries none. */
function reportOf(error: unknown): BatchReport | undefined {
  const report = error instanceof ToolError ? failedCalls.safeParse(error.details).data : undefined
  if (report === undefined) return undefined
  const outcomes = report.results.map(
    (entry) => [entry.name, outcomeOf(entry.result?.content[0]?.text)] as const,
  )
  return { attempted: report.attempted, outcomes: new Map(outcomes) }
}

/**
 * The scene state a failure's hint leads with ("scene_state: unchanged. ..."): the toolkit passes
 * on only a failure's success, error, code and hint.
 */
const sceneState = (hint: string | undefined) => /^scene_state: (\w+)\./u.exec(hint ?? '')?.[1]

/** A scene state an extension call's failure can confirm. */
type ConfirmedState = 'unchanged' | 'replaced_unsaved'

/** What a tool's failed result said, when it confirms the state; else undefined. */
function confirmedBy(report: BatchReport, tool: string, state: ConfirmedState): string | undefined {
  const ended = report.outcomes.get(tool) ?? {}
  return report.attempted === undefined && sceneState(ended.hint) === state
    ? (ended.error ?? `${tool} failed.`)
    : undefined
}

const unknownState = (scene: SceneFile, said: string, details: unknown) =>
  new ToolError(
    'EDITOR_STATE_UNKNOWN',
    `The editor didn't confirm the state of ${scene.res}, which may be replaced, saved or not: ${said} Check it in the editor.`,
    details,
  )

/**
 * The replace batch's failure: REPLACE_FAILED when the batch stopped before the extension's replace
 * ran or it confirmed the scene unchanged, else EDITOR_STATE_UNKNOWN. An error from before the
 * bridge ran passes as it is.
 */
function replaceFailure(error: unknown, scene: SceneFile): unknown {
  const bridged = error instanceof ToolError && error.code.startsWith('MCP_')
  if (!bridged) return error
  const report = reportOf(error)
  const unchanged = (said: string) =>
    new ToolError('REPLACE_FAILED', `${scene.res} is unchanged: ${said}`, error.details)
  if (report === undefined) return unknownState(scene, error.message, error.details)
  if (report.attempted === replaceTool)
    return unknownState(scene, `${replaceTool} returned no result.`, error.details)
  const replaced = report.outcomes.get(replaceTool)
  if (replaced === undefined) return unchanged(error.message)
  const said = confirmedBy(report, replaceTool, 'unchanged')
  return said === undefined
    ? unknownState(scene, replaced.error ?? error.message, error.details)
    : unchanged(said)
}

/**
 * The save batch's failure: SAVE_FAILED only when the extension's save confirmed the replacement
 * made but unsaved, else EDITOR_STATE_UNKNOWN.
 */
function saveFailure(error: unknown, scene: SceneFile): ToolError {
  const details = error instanceof ToolError ? error.details : String(error)
  const report = reportOf(error)
  const said = report === undefined ? undefined : confirmedBy(report, saveTool, 'replaced_unsaved')
  return said === undefined
    ? unknownState(scene, error instanceof Error ? error.message : String(error), details)
    : new ToolError(
        'SAVE_FAILED',
        `The replacement is made in the editor but ${scene.res} is not saved: ${said} Save it there, or undo the replacement.`,
        details,
      )
}

/** The batches of the editor route, each mapping its failure to the scene's state. */
const batchFailures = { replace: replaceFailure, save: saveFailure } as const

/** Makes a batch of bridge calls, its failure mapped to the scene's state. */
async function editorCalls(
  ctx: Context,
  scene: SceneFile,
  batch: keyof typeof batchFailures,
  calls: readonly Call[],
): Promise<unknown> {
  try {
    return await godotCall(ctx, calls)
  } catch (error) {
    throw batchFailures[batch](error, scene)
  }
}

/** The replacement id the extension's replace_instance returned, last in its batch. */
function replacementOf(results: unknown, scene: SceneFile): string {
  const replaced = callResults.safeParse(results).data?.at(-1)
  const id = outcomeOf(replaced?.result?.content[0]?.text).replacement
  if (replaced?.name !== replaceTool || id === undefined)
    throw unknownState(scene, `${replaceTool} returned no replacement id.`, { results })
  return id
}

/** Installs the extension when needed, checking a newer copy against both of the route's calls. */
async function ensureExtension(ctx: Context, bound: Readonly<Record<string, string>>) {
  const extension = await installMcpExtension(ctx.ws.root, {
    kind: 'editor',
    tools: [
      { name: replaceTool, arguments: bound },
      // The replacement id is known only once the replace has run; a string stands in for its type.
      { name: saveTool, arguments: { ...bound, replacement: '' } },
    ],
    // A new extension registers its tool when the toolkit next lists extensions, which a fresh
    // bridge session does as it connects: the install and the replacement are two sessions.
    installAndCompile: async (scripts) => {
      assertCompiles(await godotCall(ctx, extensionCalls(scripts)), scripts)
    },
    refreshExtensions: () => godotCall(ctx, [{ name: 'extensions_refresh', arguments: {} }]),
  })
  const newer = extension.filter(({ found }) => found === 'newer')
  return {
    extensionInstalled: extension.filter(({ installed }) => installed).map(({ path }) => path),
    extensionNote:
      newer.length === 0
        ? null
        : newer.map(({ path }) => `${path} has a compatible newer copy.`).join(' '),
  }
}

async function inEditor(ctx: Context, scene: SceneFile, node: string, target: SceneFile) {
  const bound = { scene: scene.res, node_path: node, new_scene: target.res }
  const extension = await ensureExtension(ctx, bound)
  const replaced = await editorCalls(ctx, scene, 'replace', [
    { name: 'scene_open', arguments: { file_path: scene.res } },
    { name: 'editor_wait_for_idle', arguments: { timeout_ms: 30_000 } },
    { name: replaceTool, arguments: bound },
  ])
  // The save is bound to the exact replacement made, and refuses once it is undone or changed.
  const replacement = replacementOf(replaced, scene)
  const saved = await editorCalls(ctx, scene, 'save', [
    { name: saveTool, arguments: { ...bound, replacement } },
  ])
  return { route: 'editor', ...extension, results: [replaced, saved].flat() }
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
  description: `Make an instanced node instance another scene in place, as the editor's Replace with Branch Scene does, keeping its name, index in the parent, owner and groups. With this checkout's editor open, godot-dev's toolkit extension does it there (first installing ${extensionPath}, which the project commits, when absent or a recognised older copy; an edited copy is refused, and a newer one must register commands compatible with both calls): as one undoable action, recorded only once every step took (otherwise undone), it keeps the instance root's effective transform and what the scene authored at paths the new scene also has (property overrides, node references, groups, editable children, added children, connections with their binds and flags), points the scene's other node references into the instance at the new nodes, then saves that exact replacement and checks the written file, and lists in lost what it couldn't keep; it refuses a scene with unsaved changes (Godot 4.7+), a new scene that is the old one or is or depends on the scene, an added child whose name the new scene already has there, and a connection the new scene already makes with other binds or flags. A failure names the scene's state where the editor confirms it: REPLACE_FAILED leaves it unchanged, SAVE_FAILED leaves the replacement made but unsaved in the editor, and EDITOR_STATE_UNKNOWN means it couldn't be confirmed (a call with no result, or an undo between the replacement and its save); check the scene in the editor then. With no editor open it edits the .tscn's instance reference (route text), leaving the scene's entries under the node, which Godot drops on load where the new scene lacks their path: lost lists those when the new scene is a .tscn, and is 'unknown' for a .scn or imported scene. Off Linux only editors godot-dev started are seen, so close an editor opened by hand before the text route runs.`,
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
